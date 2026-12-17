import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root, payload, corpus, baselineMode] = process.argv.slice(2);
const sha = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = sha(payload);
const channel = corpus === "channel-bias" || corpus === "channel-threshold";
const label = corpus === "channel-label";
const names = label ? ["calibratedColor", "pcmLabels"] :
  corpus === "channel-threshold" ? ["headroom", "highlights", "maskedColor", "quietStereo"] :
  corpus === "channel-bias" ? ["colorKnee", "stereoLimiter", "stereoOffset", "tint"] :
  corpus === "delta" ? ["brightening", "increasedCounters", "positivePcm", "signedDelta"] :
  ["changedCounters", "floorDepth", "lowerEnvelope", "shadowBlend"];
const profiles = label ? ["plain", "polyfill", "control", "auto", "native", "hand"] :
  channel ? ["plain", "native-control", "native", "hand"] :
  baselineMode === "shipped" ? ["plain", "shipped", "auto"] :
  ["plain", "polyfill", "control", "auto", "native-control", "native", "hand"];
const comparisons = label ? [["plain", "native"], ["hand", "native"], ["plain", "auto"], ["polyfill", "auto"], ["control", "auto"]] :
  channel ? [["plain", "native"], ["native-control", "native"], ["hand", "native"]] :
  baselineMode === "shipped" ? [["shipped", "auto"], ["plain", "auto"]] : [
  ["plain", "auto"], ["polyfill", "auto"], ["control", "auto"],
  ["plain", "native"], ["native-control", "native"], ["hand", "native"],
];
const median = values => [...values].sort((a, b) => a - b)[4];
const validateSamples = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
};
const rate = (size, first, second, scale) =>
  (4194304 / size) * size * scale / (1048576 * Math.sqrt(first * second));
const orders = ["forward", "reverse"];
function rows(phase, file) {
  const result = readFileSync(join(root, `results-${phase}`, `${file}.jsonl`), "utf8")
    .trim().split("\n").map(line => JSON.parse(line));
  for (const row of result) assert.equal(row.inputSha256, inputSha256);
  return result;
}

for (const phase of [0, 1]) for (const size of [65536, 1048576]) {
  const calls = 4194304 / size;
  for (const engine of ["v8", "jsc", "wago"]) {
    const hashes = Object.fromEntries(profiles.map(profile =>
      [profile, sha(join(root, engine, `${profile}.wasm`))]));
    const wago = engine === "wago";
    const captures = wago ? orders.map(order => {
      const samples = rows(phase, `wago-${order}-${size}`);
      assert.deepEqual(samples.map(row => `${row.kernel}:${row.name}`).sort(),
        names.flatMap(name => profiles.map(profile => `${name}:${profile}`)).sort());
      for (const row of samples) {
        assert.equal(row.size, size);
        assert.equal(row.calls, calls);
        assert.equal(row.order, order);
        assert.equal(row.bufferPhase, phase);
        assert.equal(row.sha256, hashes[row.name]);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        validateSamples(row.samplesNS);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      return samples;
    }) : undefined;
    for (const [baseline, candidate] of comparisons) {
      const pair = captures ?? orders.map((order, reverse) => {
        const samples = rows(phase, `${engine}-${baseline}-${candidate}-${order}-${size}`);
        assert.deepEqual(samples.map(row => row.name).sort(), names);
        const orderHashes = [hashes[baseline], hashes[candidate]];
        if (reverse) orderHashes.reverse();
        for (const row of samples) {
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.deepEqual(row.bufferPhases, [phase, phase]);
          assert.deepEqual(row.moduleSha256, orderHashes);
          for (const index of [0, 1]) validateSamples(row.samples.map(sample => sample[index]));
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
        }
        return samples;
      });
      for (const kernel of names) {
        const rates = [baseline, candidate].map((profile, index) => {
          const [first, second] = pair.map((samples, reverse) => wago
            ? samples.find(row => row.kernel === kernel && row.name === profile).medianNS
            : median(samples.find(row => row.name === kernel).samples.map(sample => sample[index ^ reverse])));
          return rate(size, first, second, wago ? 1e9 : 1e3);
        });
        console.log(JSON.stringify({
          phase, size, engine, kernel, baseline, candidate, baselineMiBs: rates[0], candidateMiBs: rates[1],
          speedup: rates[1] / rates[0],
        }));
      }
    }
  }
}
