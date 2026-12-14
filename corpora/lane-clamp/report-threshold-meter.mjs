import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const words = process.argv.includes("--words");
const root = process.argv.slice(2).find(arg => arg !== "--words") ??
  (words ? "build/threshold-meter-words" : "build/threshold-meter");
const kernels = ["highlightMeter", "shadowMeter", "pcmGateMeter", "pcmFloorMeter"];
const profiles = ["plain", "hand", "control", ...(words ? ["output", "source"] : ["simd", "mixed"])];
const pairs = words ? ["control-source", "output-source", "hand-source", "plain-source"] :
  ["plain-control", "control-simd", "control-mixed", "hand-mixed", "simd-mixed"];
const orders = ["forward", "reverse"];
const read = file => readFileSync(`${root}/${file}`);
const sha = file => createHash("sha256").update(read(file)).digest("hex");
const input = sha("input.bin");
const load = file => read(`results/${file}.jsonl`).toString().trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const mean = samples => {
  assert.equal(samples.length, 2);
  return Math.sqrt(samples[0] * samples[1]);
};

for (const size of [65536, 1048576]) for (const engine of ["v8", "jsc", "wago"]) {
  const hashes = Object.fromEntries(profiles.map(profile => [profile, sha(`${engine}/${profile}.wasm`)]));
  const rates = new Map();
  const record = (kernel, pair, profile, rate) => {
    assert.ok(kernels.includes(kernel));
    const key = [kernel, pair, profile].join("/");
    if (!rates.has(key)) rates.set(key, []);
    rates.get(key).push(rate);
  };
  for (const [index, order] of orders.entries()) {
    if (engine === "wago") {
      const rows = load(`wago-${order}-${size}`);
      assert.equal(rows.length, kernels.length * profiles.length);
      for (const row of rows) {
        assert.deepEqual([row.arch, row.inputSha256, row.size, row.calls, row.bufferPhase, row.order, row.sha256],
          ["arm64", input, size, 8388608 / size, 0, order, hashes[row.name]]);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.medianNS, median(row.samplesNS));
        record(row.kernel, "all", row.name, 8e9 / row.medianNS);
      }
    } else for (const pair of pairs) {
      const [left, right] = pair.split("-");
      const rows = load(`${engine}-${pair}-${order}-${size}`);
      assert.deepEqual(rows.map(row => row.name), kernels);
      for (const row of rows) {
        assert.deepEqual([row.arch, row.engine, row.inputSha256, row.length, row.callsPerRound, row.bufferPhases],
          ["arm64", engine === "v8" ? "V8" : "JavaScriptCore", input, size, 8388608 / size, [0, 0]]);
        assert.deepEqual(row.moduleSha256, index ? [hashes[right], hashes[left]] : [hashes[left], hashes[right]]);
        record(row.name, pair, left, 8000 / median(row.samples.map(samples => samples[index])));
        record(row.name, pair, right, 8000 / median(row.samples.map(samples => samples[1 - index])));
      }
    }
  }
  for (const kernel of kernels) {
    const comparisons = Object.fromEntries(pairs.map(pair => {
      const names = pair.split("-");
      const [before, after] = names.map(profile =>
        mean(rates.get([kernel, engine === "wago" ? "all" : pair, profile].join("/"))));
      return [pair, { before, after, gain: after / before }];
    }));
    console.log(JSON.stringify({ size, engine, kernel, comparisons }));
  }
}
