import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [root, receipts, revision] = process.argv.slice(2);
const read = (file) => readFileSync(`${receipts}/${file}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const median = (values) => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const paired = (before, after) => median(before.map((value, i) => value / after[i]));
const throughput = (bytes, calls, ns) => bytes * calls * 1e9 / (1048576 * ns);

for (const fixture of ["long", "twitter"]) {
  const input = `${root}/payloads/${fixture}.min.json`;
  const bytes = readFileSync(input).length;
  const inputHash = digest(input);
  for (const [name, engine] of [["v8", "V8"], ["jsc", "JavaScriptCore"]]) {
    for (const candidate of ["1", "probe"]) {
      const rows = read(`json-${fixture}-${name}-${candidate}`);
      assert.deepEqual(rows.map(row => row.operation), ["validate", "quote"]);
      for (const row of rows) {
        assert.equal(row.inputSha256, inputHash);
        assert.deepEqual(row.moduleSha256, ["0", candidate].map(mode => digest(`${root}/json/${name}-${mode}.wasm`)));
        assert.equal(row.calls, 128);
        assert.equal(row.warmup, 12);
        const baseline = row.samples.map(row => row[0]);
        const optimized = row.samples.map(row => row[1]);
        const ratio = paired(baseline, optimized);
        assert.equal(row.median, ratio);
        if (row.operation === "validate") console.log(JSON.stringify({ fixture, engine, candidate,
          baselineMiB: throughput(bytes, row.calls, median(baseline) * 1e6),
          optimizedMiB: throughput(bytes, row.calls, median(optimized) * 1e6), ratio }));
      }
    }
  }
  const captures = ["forward", "reverse"].map(order => {
    const rows = read(`json-${fixture}-wago-${order}`);
    assert.deepEqual(rows.map(row => row.profile).toSorted(), ["0", "1", "probe"]);
    for (const row of rows) {
      assert.deepEqual([row.engine, row.order, row.model, row.revision, row.phase],
        ["Wago", order, fixture, revision, "validate"]);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.length, bytes);
      assert.equal(row.moduleSha256, digest(`${root}/json/wago-${row.profile}.wasm`));
      assert.equal(row.medianNS, median(row.samplesNS));
      assert.equal(row.calls, rows[0].calls);
    }
    return Object.fromEntries(rows.map(row => [row.profile, row]));
  });
  const gmean = ([a, b]) => Math.sqrt(a * b);
  const rate = mode => gmean(captures.map(rows => throughput(bytes, rows[mode].calls, rows[mode].medianNS)));
  for (const candidate of ["1", "probe"]) console.log(JSON.stringify({ fixture, engine: "Wago", candidate,
    baselineMiB: rate("0"), optimizedMiB: rate(candidate),
    ratio: gmean(captures.map(rows => paired(rows["0"].samplesNS, rows[candidate].samplesNS))) }));
}
