import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, inputPath, directory, prefix = "", useWago] = process.argv.slice(2);
const hash = data => createHash("sha256").update(data).digest("hex");
const input = hash(readFileSync(inputPath));
const root = process.env.AS_SIMD_ROTATE_ROOT ?? "build/rotate-chains";
const files = (engine, profile) => hash(readFileSync(`${root}/${arch}-${engine}/${profile}.wasm`));
const lines = name => readFileSync(join(directory, prefix + name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const sweep = process.env.AS_SIMD_ROTATE_MEMORY_SWEEP === "1";
const pipeline = process.env.AS_SIMD_ROTATE_PIPELINE_SWEEP === "1";
const variable = process.env.AS_SIMD_ROTATE_VARIABLE === "1";
const bytes = process.env.AS_SIMD_ROTATE_BYTES === "1";
const revision = process.env.WAGO_STREAM_REVISION ?? "227dfd64ddb3760ae8547eb69a27da38c6cd8676";
const orders = ["forward", "reverse"];
const kernels = ["rotateMix", "hashRounds", "rotateScramble"];
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.slice().sort((a, b) => a - b)[4];
};
function rates(a, b) {
  return Math.sqrt(a * b).toFixed(2);
}
const comparisons = [["plain", "mixed"], ["control", "mixed"], ["control", "gp"], ["hand", "gp"]];
const profiles = ["plain", "control", "mixed", "gp", "hand", "auto"];
if (sweep) {
  comparisons.push(["plain", "gp"], ["gp", "gp-load"], ["gp", "gp-store"], ["gp", "gp-both"]);
  profiles.push("gp-load", "gp-store", "gp-both");
}
if (sweep || arch === "x64" || variable || bytes) {
  comparisons.push(["plain", "auto"], ["control", "auto"], ["hand", "auto"]);
}
if (bytes) comparisons.push(["plain", "control"], ["hand", "mixed"], ["mixed", "gp"]);
if (pipeline) {
  comparisons.splice(0, comparisons.length, ["plain", "pipeline4"], ["hand", "pipeline4"],
    ["auto", "pipeline4"], ["mixed", "pipeline4"], ["serial4", "pipeline4"], ["serial8", "pipeline8"]);
  profiles.splice(0, profiles.length, "plain", "hand", "auto", "mixed", "serial4", "serial8", "pipeline4", "pipeline8");
}
for (const length of pipeline ? [65536, 1048576] : sweep ? [1024, 65536, 1048576] : [65536]) {
  const suffix = sweep || pipeline ? `-${length}` : "";
  const sizeLabel = sweep || pipeline ? [length] : [];
  for (const [runtime, engine] of [["node", "v8"], ["bun", "jsc"]]) {
    for (const [before, after] of comparisons) {
      const records = orders.map(order => lines(`${runtime}-${before}-${after}-${order}${suffix}`));
      for (const kernel of kernels) {
        const samples = records.map((rows, i) => {
          const row = rows.find(r => r.name === kernel);
          assert.equal(row.inputSha256, input);
          assert.equal(row.length, length);
          if (sweep || variable || bytes || pipeline) {
            assert.equal(row.arch, arch);
            assert.equal(row.callsPerRound, (variable || pipeline ? 4194304 : 16777216) / length);
          }
          const profiles = i ? [after, before] : [before, after];
          assert.deepEqual(row.moduleSha256, profiles.map(name => files(engine, name)));
          assert.equal(median(row.samples.map(([a, b]) => a / b)), row.median);
          const factor = row.callsPerRound * row.length * 1000 / 1048576;
          const rate = profiles.map((_, slot) => factor / median(row.samples.map(pair => pair[slot])));
          return i ? rate.reverse() : rate;
        });
        console.log(runtime, ...sizeLabel, kernel, before + ":" + after, rates(samples[0][0], samples[1][0]),
          rates(samples[0][1], samples[1][1]));
      }
    }
  }
  if (useWago === "wago") {
    const records = orders.map(order => lines(`wago-${order}${suffix}`));
    for (const kernel of kernels) {
      for (const profile of profiles) {
        const speeds = records.map((rows, i) => {
          const row = rows.find(r => r.kernel === kernel && r.name === profile);
          assert.equal(row.inputSha256, input);
          assert.equal(row.sha256, files("wago", profile));
          assert.equal(row.order, orders[i]);
          assert.equal(row.size, length);
          if (sweep || variable || bytes || pipeline) {
            assert.equal(row.arch, arch);
            assert.equal(row.calls, (pipeline ? 4194304 : 33554432) / length);
          }
          assert.equal(row.wagoRevision, revision);
          assert.equal(median(row.samplesNS), row.medianNS);
          return row.calls * row.size * 1e9 / 1048576 / row.medianNS;
        });
        console.log("wago", ...sizeLabel, kernel, profile, rates(...speeds));
      }
    }
  }
}
