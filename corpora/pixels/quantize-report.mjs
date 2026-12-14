import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const signed = process.argv.includes("--signed");
const root = process.argv.slice(2).find(arg => arg !== "--signed") ??
  (signed ? "build/pixels/quantize-signed" : "build/pixels/quantize");
const profiles = ["plain", "control", "hand", "auto"];
const kernels = signed ? ["signedImageBytes", "audioPCM8", "audioPCM16"] : ["imageBytes", "normalizedBytes", "depthU16"];
const read = file => readFileSync(`${root}/${file}`);
const sha = file => createHash("sha256").update(read(file)).digest("hex");
const load = file => read(file + ".jsonl").toString().trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const mean = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);

for (const fixture of ["normalized", signed ? "audio" : "depth"]) for (const size of [65536, 1048576]) {
  const input = sha(fixture + ".bin");
  for (const [runtime, dir, engine] of [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"], ["wago", "wago", "Wago"]]) {
    const hashes = Object.fromEntries(profiles.map(profile => [profile, sha(`${dir}/${profile}.wasm`)]));
    const rates = Object.fromEntries(kernels.map(kernel => [kernel, { plain: [], control: [], hand: [], auto: [] }]));
    const paired = Object.fromEntries(kernels.map(kernel => [kernel, { plain: [], control: [], hand: [] }]));
    for (const [i, order] of ["forward", "reverse"].entries()) {
      if (runtime === "wago") {
        const rows = load(`wago-${fixture}-${size}-${order}`);
        assert.equal(rows.length, kernels.length * profiles.length);
        for (const row of rows) {
          assert.deepEqual([row.arch, row.inputSha256, row.size, row.calls, row.bufferPhase, row.order, row.sha256],
            ["arm64", input, size, 4194304 / size, 0, order, hashes[row.name]]);
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.medianNS, median(row.samplesNS));
          rates[row.kernel][row.name].push(4e9 / row.medianNS);
        }
      } else for (const profile of profiles.slice(0, -1)) {
        const rows = load(`${runtime}-${fixture}-${size}-${profile}-${order}`);
        assert.deepEqual(rows.map(row => row.name), kernels);
        for (const row of rows) {
          assert.deepEqual([row.arch, row.engine, row.inputSha256, row.length, row.callsPerRound, row.bufferPhases],
            ["arm64", engine, input, size, 4194304 / size, [0, 0]]);
          assert.deepEqual(row.moduleSha256, i === 0 ? [hashes[profile], hashes.auto] : [hashes.auto, hashes[profile]]);
          rates[row.name][profile].push(4000 / median(row.samples.map(pair => pair[i])));
          paired[row.name][profile].push(4000 / median(row.samples.map(pair => pair[1 - i])));
        }
      }
    }
    for (const [kernel, result] of Object.entries(rates)) {
      for (const profile of profiles.slice(0, -1)) assert.equal(result[profile].length, 2);
      const [plain, control, hand] = profiles.slice(0, -1).map(profile => mean(result[profile]));
      const [auto, autoVsControl, autoVsHand] = profiles.slice(0, -1).map(profile => {
        const measured = runtime === "wago" ? result.auto : paired[kernel][profile];
        assert.equal(measured.length, 2);
        return mean(measured);
      });
      console.log(JSON.stringify({ fixture, size, engine, kernel, plain, control, hand, auto,
        autoVsControl, autoVsHand, versusPlain: auto / plain,
        versusControl: autoVsControl / control, versusHand: autoVsHand / hand }));
    }
  }
}
