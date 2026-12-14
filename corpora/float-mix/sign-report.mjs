import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = process.argv[2] ?? "build/float-formats/sign";
const read = file => readFileSync(`${root}/${file}`);
const hash = file => createHash("sha256").update(read(file)).digest("hex");
const load = file => read(file + ".jsonl").toString().trim().split("\n").map(JSON.parse);
const profiles = ["simd", "control", "fused"];
const kernels = ["audioEnvelope", "negativeMagnitude64", "rectifiedGain", "invertAndAttenuate"];
const engines = [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"], ["wago", "wago", "Wago"]];
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const geomean = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);

for (const fixture of ["audio", "full"]) {
  const inputSha = hash(fixture + ".bin");
  for (const size of [65536, 1048576]) {
    for (const [runtime, dir, engine] of engines) {
      const hashes = Object.fromEntries(profiles.map(name => [name, hash(`${dir}/${name}.wasm`)]));
      const series = Object.fromEntries(kernels.map(name => [name, { simd: [], control: [], fused: [] }]));
      for (const [index, order] of ["forward", "reverse"].entries()) {
        if (runtime === "wago") {
          const rows = load(`wago-${fixture}-${size}-${order}`);
          assert.equal(rows.length, kernels.length * profiles.length);
          for (const row of rows) {
            assert.deepEqual([row.arch, row.inputSha256, row.sha256, row.size, row.calls, row.bufferPhase, row.order],
              ["arm64", inputSha, hashes[row.name], size, 4194304 / size, 0, order]);
            assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
            assert.equal(row.medianNS, median(row.samplesNS));
            series[row.kernel][row.name].push(4e9 / row.medianNS);
          }
        } else {
          for (const baseline of ["simd", "control"]) {
            const rows = load(`${runtime}-${fixture}-${size}-${baseline}-${order}`);
            assert.deepEqual(rows.map(row => row.name), kernels);
            const pair = [hashes[baseline], hashes.fused];
            for (const row of rows) {
              assert.deepEqual([row.arch, row.engine, row.length, row.callsPerRound, row.bufferPhases, row.inputSha256],
                ["arm64", engine, size, 4194304 / size, [0, 0], inputSha]);
              assert.deepEqual(row.moduleSha256, index === 0 ? pair : pair.toReversed());
              series[row.name][baseline].push(4000 / median(row.samples.map(pair => pair[index])));
              series[row.name].fused.push(4000 / median(row.samples.map(pair => pair[1 - index])));
            }
          }
        }
      }
      for (const [kernel, results] of Object.entries(series)) {
        assert.equal(results.simd.length, 2);
        assert.equal(results.control.length, 2);
        assert.equal(results.fused.length, runtime === "wago" ? 2 : 4);
        const [simd, control, fused] = profiles.map(profile => geomean(results[profile]));
        console.log(JSON.stringify({ fixture, size, engine, kernel, simd, control, fused,
          versusControl: fused / control, versusNative: fused / simd }));
      }
    }
  }
}
