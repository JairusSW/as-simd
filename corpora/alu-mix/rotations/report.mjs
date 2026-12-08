import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, inputPath, directory, prefix = "", useWago] = process.argv.slice(2);
const hash = data => createHash("sha256").update(data).digest("hex");
const input = hash(readFileSync(inputPath));
const files = (engine, profile) => hash(readFileSync(`build/rotate-chains/${arch}-${engine}/${profile}.wasm`));
const lines = name => readFileSync(join(directory, prefix + name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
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
for (const [runtime, engine] of [["node", "v8"], ["bun", "jsc"]]) {
  for (const [before, after] of [["plain", "mixed"], ["control", "mixed"], ["control", "gp"], ["hand", "gp"], ["plain", "auto"], ["control", "auto"], ["hand", "auto"]]) {
    if (arch === "arm64" && after === "auto") continue;
    const records = orders.map(order => lines(`${runtime}-${before}-${after}-${order}`));
    for (const kernel of kernels) {
      const samples = records.map((rows, i) => {
        const row = rows.find(r => r.name === kernel);
        assert.equal(row.inputSha256, input);
        assert.equal(row.length, 65536);
        const profiles = i ? [after, before] : [before, after];
        assert.deepEqual(row.moduleSha256, profiles.map(name => files(engine, name)));
        assert.equal(median(row.samples.map(([a, b]) => a / b)), row.median);
        const factor = row.callsPerRound * row.length * 1000 / 1048576;
        const rate = profiles.map((_, slot) => factor / median(row.samples.map(pair => pair[slot])));
        return i ? rate.reverse() : rate;
      });
      console.log(runtime, kernel, before + ":" + after, rates(samples[0][0], samples[1][0]),
        rates(samples[0][1], samples[1][1]));
    }
  }
}
if (useWago === "wago") {
  const records = orders.map(order => lines("wago-" + order));
  for (const kernel of kernels) {
    for (const profile of ["plain", "control", "mixed", "gp", "hand", "auto"]) {
      const speeds = records.map((rows, i) => {
        const row = rows.find(r => r.kernel === kernel && r.name === profile);
        assert.equal(row.inputSha256, input);
        assert.equal(row.sha256, files("wago", profile));
        assert.equal(row.order, orders[i]);
        assert.equal(row.size, 65536);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(median(row.samplesNS), row.medianNS);
        return row.calls * row.size * 1e9 / 1048576 / row.medianNS;
      });
      console.log("wago", kernel, profile, rates(...speeds));
    }
  }
}
