import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [fixture, directory, literalSize, revision] = process.argv.slice(2);
const size = Number(literalSize);
const calls = 4194304 / size;
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = digest(fixture);
const read = name => readFileSync(join(directory, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const gmean = pair => Math.sqrt(pair[0] * pair[1]);
const mixed = process.env.AS_SIMD_DELTA_MIXED === "1";
const packed = process.env.AS_SIMD_DELTA_PACKED === "1";
const arch = process.env.AS_SIMD_DELTA_TARGET ?? "arm64";
const build = process.env.AS_SIMD_DELTA_DIR ?? "build/delta-count";
const bufferPhase = process.env.AS_SIMD_BUFFER_PHASE;
const profiles = packed ? ["plain", "control", "hand", "staged", "staged8", "narrow", "narrow8", "narrow-gp8"] :
  mixed ? ["staged", "staged8", "mixed", "mixed8", "extract"] :
  ["plain", "control", "hand", "ordered", "staged"];
const pairs = packed ? [
  ["plain", "narrow"], ["control", "narrow"], ["hand", "narrow"], ["staged", "narrow"], ["staged8", "narrow8"], ["narrow8", "narrow-gp8"],
  ["plain", "narrow8"], ["plain", "narrow-gp8"], ["hand", "narrow8"], ["hand", "narrow-gp8"],
] : mixed ? [
  ["staged", "staged8"], ["staged", "mixed"], ["staged", "mixed8"], ["staged8", "mixed8"], ["staged", "extract"],
] : ["ordered", "staged"].flatMap(variant => ["plain", "control", "hand"].map(base => [base, variant]));
const kernels = ["deltaChanged", "deltaMatched"];
for (const engine of ["v8", "jsc", "wago"]) {
  const hashes = Object.fromEntries(profiles.map(name => [name, digest(join(build, engine, name + ".wasm"))]));
  const wago = engine === "wago" && ["forward", "reverse"].map(order => {
    const records = read("wago-" + order);
    assert.equal(records.length, profiles.length * kernels.length);
    for (const row of records) {
      assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
      assert.equal(row.wagoRevision, revision);
      assert.equal(row.order, order);
      assert.equal(row.calls, calls);
      assert.equal(row.size, size);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.sha256, hashes[row.name]);
      assert.equal(row.medianNS, median(row.samplesNS));
      if (bufferPhase !== undefined) assert.equal(row.bufferPhase, Number(bufferPhase));
    }
    return records;
  });
  for (const [base, variant] of pairs) {
    const js = !wago && ["forward", "reverse"].map((order, i) => {
      const records = read([engine, base, variant, order].join("-"));
      assert.deepEqual(records.map(row => row.name), kernels);
      for (const row of records) {
        assert.equal(row.arch, arch);
        assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
        assert.equal(row.length, size);
        assert.equal(row.callsPerRound, calls);
        assert.equal(row.inputSha256, inputSha256);
        if (bufferPhase !== undefined) assert.deepEqual(row.bufferPhases, [Number(bufferPhase), Number(bufferPhase)]);
        assert.deepEqual(row.moduleSha256, i ? [hashes[variant], hashes[base]] : [hashes[base], hashes[variant]]);
      }
      return records;
    });
    for (const kernel of kernels) {
      let paired;
      if (wago) {
        paired = wago.map(rows => [base, variant].map(profile => {
          const found = rows.filter(row => row.name === profile && row.kernel === kernel);
          assert.equal(found.length, 1);
          return found[0].samplesNS;
        }));
      } else {
        paired = js.map((rows, i) => [0, 1].map(j =>
          rows.find(row => row.name === kernel).samples.map(pair => pair[i ^ j] * 1000000)));
      }
      const rate = index => size * calls * 1e9 / (1048576 * gmean(paired.map(pair => median(pair[index]))));
      const speedup = gmean(paired.map(([before, after]) => median(before.map((sample, i) => sample / after[i]))));
      console.log(JSON.stringify({ engine, kernel, size, base, variant, baseMiBps: rate(0), candidateMiBps: rate(1), speedup }));
    }
  }
}
