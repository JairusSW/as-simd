import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [input, receipts] = process.argv.slice(2);
const modulesDir = process.env.AS_SIMD_BLEND_DIR ?? "build/frame-blend-signed";
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const read = file => {
  const data = readFileSync(join(receipts, file));
  return (file.endsWith(".gz") ? gunzipSync(data) : data).toString().trim().split("\n").map(JSON.parse);
};
const kernels = ["blend8", "blend16"];
let comparisons = 0;
for (const file of readdirSync(receipts)) {
  const match = /^(x64|arm64)-(v8|jsc|wago)(?:-(plain|hand|shift))?-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  const [, arch, engine, base, length] = match;
  const bytes = Number(length);
  const calls = 33554432 / bytes;
  const hashes = profile => hash(join(modulesDir, arch + "-" + engine, profile + ".wasm"));
  const runs = [read(file), read(file.replace("-forward-", "-reverse-"))];
  const rate = (unit, elapsed) => bytes * calls * unit / (1048576 * Math.sqrt(elapsed[0] * elapsed[1]));
  comparisons++;
  for (const kernel of kernels) {
    if (engine === "wago") {
      assert.ok(runs.every(rows => rows.length === 8));
      const rates = {};
      for (const profile of ["plain", "hand", "shift", "auto"]) {
        rates[profile] = rate(1e9, runs.map((rows, j) => {
          const [row, ...extra] = rows.filter(r => r.kernel === kernel && r.name === profile);
          assert.equal(extra.length, 0);
          assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
          assert.equal(row.order, j ? "reverse" : "forward");
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.sha256, hashes(profile));
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.size, bytes);
          assert.equal(row.calls, calls);
          assert.equal(row.medianNS, median(row.samplesNS));
          return row.medianNS;
        }));
      }
      console.log(JSON.stringify({ arch, engine, bytes, kernel, rates }));
      continue;
    }
    const modules = [hashes(base), hashes("auto")];
    const samples = runs.map((rows, j) => {
      assert.equal(rows.length, 2);
      const [row, ...extra] = rows.filter(r => r.name === kernel);
      assert.equal(extra.length, 0);
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
      assert.equal(row.inputSha256, inputHash);
      assert.deepEqual(row.moduleSha256, j ? modules.toReversed() : modules);
      assert.equal(row.length, bytes);
      assert.equal(row.callsPerRound, calls);
      assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
      return row.samples;
    });
    const [baseline, automatic] = [0, 1].map(i => rate(1000,
      samples.map((rows, j) => median(rows.map(row => row[(i + j) % 2])))));
    console.log(JSON.stringify({ arch, engine, bytes, kernel, base, baseline, automatic }));
  }
}
assert.ok(comparisons);
