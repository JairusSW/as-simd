import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [modules, inputs, results, revision = "b5d7fd131a4080d465c56de1ddd0265849398e8e", ...selected] = process.argv.slice(2);
assert.ok(modules && inputs && results, "usage: report-projected-json.mjs MODULES INPUTS RESULTS");
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[8] + sorted[9]) / 2;
};
console.log("| Model | Operation | Control MiB/s | Fused MiB/s | Speedup |");
console.log("|---|---|---:|---:|---:|");
for (const model of selected.length ? selected : ["canada", "citm_catalog", "twitter"]) {
  const inputSha256 = hash(`${inputs}/${model}.min.json`);
  const moduleHashes = ["0", "1"].map(profile => hash(`${modules}/${model}-${profile}.wasm`));
  const runs = ["forward", "reverse"].map(order => {
    const rows = readFileSync(`${results}/${model}-${order}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(rows.length, 4);
    for (const row of rows) {
      assert.equal(row.model, model);
      assert.equal(row.order, order);
      assert.equal(row.engine, "Wago");
      assert.equal(row.revision, revision);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.moduleSha256, moduleHashes[Number(row.profile)]);
      assert.equal(row.samplesNS.length, 9);
      assert.ok(row.samplesNS.every(ns => ns > 0));
    }
    return rows;
  });
  for (const row of runs.flat()) assert.deepEqual(row.codegen, runs[0][0].codegen);
  for (const phase of ["parse", "serialize"]) {
    const paired = runs.flatMap(rows => {
      const control = rows.find(row => row.phase === phase && row.profile === "0");
      const fused = rows.find(row => row.phase === phase && row.profile === "1");
      assert.equal(control.length, fused.length);
      assert.equal(control.calls, fused.calls);
      const work = 1e9 * control.length * control.calls / 1048576;
      return control.samplesNS.map((ns, i) => [work / ns, work / fused.samplesNS[i]]);
    });
    const control = median(paired.map(([a]) => a)).toFixed(0);
    const fused = median(paired.map(([, b]) => b)).toFixed(0);
    const speedup = median(paired.map(([a, b]) => b / a)).toFixed(3);
    console.log(`| ${model} | ${phase} | ${control} | ${fused} | ${speedup}× |`);
  }
}
