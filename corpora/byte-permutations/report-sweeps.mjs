import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const results = process.argv[2];
assert.ok(results, "pass the sweep results directory");
const read = name => readFileSync(`${results}/${name}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
console.log("| Map class | Runtime | Programs | Geometric gain | Lowest gain |");
console.log("| --- | --- | ---: | ---: | ---: |");
for (const mode of ["pixel", "word-swaps"]) {
  for (const engine of ["v8", "jsc"]) {
    const forward = read(`${mode}-${engine}-forward`);
    const reverse = read(`${mode}-${engine}-reverse`);
    assert.equal(forward.length, mode === "pixel" ? 24 : 28);
    assert.equal(reverse.length, forward.length);
    const gains = forward.map((row, i) => {
      const flipped = reverse[i];
      assert.equal(flipped.name, row.name);
      assert.equal(row.length, 1048576);
      assert.equal(flipped.length, row.length);
      assert.deepEqual(row.moduleSha256, [...flipped.moduleSha256].reverse());
      assert.equal(row.samples.length, 9);
      assert.equal(flipped.samples.length, 9);
      return Math.sqrt(row.median / flipped.median);
    });
    const mean = Math.exp(gains.reduce((sum, gain) => sum + Math.log(gain), 0) / gains.length);
    console.log(`| ${mode} | ${engine} | ${gains.length} | ${mean.toFixed(3)}× | ${Math.min(...gains).toFixed(3)}× |`);
  }
}
