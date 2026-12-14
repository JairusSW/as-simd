import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const meter = process.argv.includes("--meter");
const monitor = process.argv.includes("--monitor");
const words = process.argv.includes("--quantize-words");
const wordMeter = process.argv.includes("--word-meter");
const root = process.argv.slice(2).find(arg => !arg.startsWith("--")) ??
  (wordMeter ? "build/quantize-word-meter" : words ? "build/quantize-words" : monitor ? "build/packed-monitor"
    : meter ? "build/packed-meter" : "build/packed-fingerprint");
const alternatives = wordMeter ? ["native", "popcnt", "pair"] : words ? ["native", "polyfill"] : monitor ? ["vectors", "staged", "words2"]
  : meter ? ["direct", "pack", "split"] : ["vectors", "words2", "words4"];
const profiles = ["plain", "control", "hand", ...alternatives];
const kernels = wordMeter ? ["pcmWordMeter", "lumaWordMeter"] : words ? ["audioPCM16", "lumaBytes", "depthU16"] : monitor ? ["pcmMonitor", "lumaMonitor"]
  : meter ? ["pcmMeter", "lumaMeter"] : ["pcmFingerprint", "pixelFingerprint"];
const orders = ["forward", "reverse"];
const read = path => readFileSync(`${root}/${path}`);
const digest = path => createHash("sha256").update(read(path)).digest("hex");
const input = digest("audio.bin");
const load = path => read(`results/${path}.jsonl`).toString().trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
for (const size of words || wordMeter ? [65536, 1048576] : [1024, 65536, 1048576]) {
  for (const [runtime, dir, engine] of [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"], ["wago", "wago", "Wago"]]) {
    const hashes = Object.fromEntries([...profiles, "auto"].map(name => [name, digest(`${dir}/${name}.wasm`)]));
    for (const profile of profiles) {
      const runs = orders.map(order => load(runtime === "wago" ? `wago-${size}-${order}` : `${runtime}-${size}-${profile}-${order}`));
      for (const kernel of kernels) {
        const rates = runs.map((rows, i) => {
          if (runtime === "wago") {
            assert.equal(rows.length, kernels.length * (profiles.length + 1));
            return [profile, "auto"].map(name => {
              const row = rows.find(row => row.name === name && row.kernel === kernel);
              assert.deepEqual([row.arch, row.inputSha256, row.sha256, row.bufferPhase, row.order, row.size, row.calls],
                ["arm64", input, hashes[name], 0, orders[i], size, 4194304 / size]);
              assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
              assert.equal(row.medianNS, median(row.samplesNS));
              return 4e9 / row.medianNS;
            });
          }
          assert.deepEqual(rows.map(row => row.name), kernels);
          const row = rows.find(row => row.name === kernel);
          assert.deepEqual([row.arch, row.engine, row.inputSha256, row.bufferPhases, row.length, row.callsPerRound],
            ["arm64", engine, input, [0, 0], size, 4194304 / size]);
          assert.deepEqual(row.moduleSha256, i === 0 ? [hashes[profile], hashes.auto] : [hashes.auto, hashes[profile]]);
          assert.equal(row.median, median(row.samples.map(([first, second]) => first / second)));
          return [i, 1 - i].map(column => 4000 / median(row.samples.map(pair => pair[column])));
        });
        const baseline = Math.sqrt(rates[0][0] * rates[1][0]);
        const auto = Math.sqrt(rates[0][1] * rates[1][1]);
        console.log(JSON.stringify({ size, engine, kernel, profile, baseline, auto, ratio: auto / baseline }));
      }
    }
  }
}
