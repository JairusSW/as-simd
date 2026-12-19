import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root, payload] = process.argv.slice(2);
assert.ok(root && payload, "pass the extracted receipt directory and pinned input");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const inputHash = hash(readFileSync(payload));
const moduleHash = Object.fromEntries(["plain", "portable", "factor2"]
  .map(name => [name, hash(readFileSync(join(root, name + ".wasm")))]));
const median = values => values.toSorted((a, b) => a - b)[4];
for (const runtime of ["node", "bun"]) {
  for (const phase of [0, 1]) {
    for (const variant of ["portable", "factor2"]) {
      const pair = ["forward", "reverse"].map((order, i) => {
        const rows = readFileSync(join(root, `${runtime}-${phase}-${variant}-${order}.jsonl`), "utf8")
          .trim().split("\n").map(JSON.parse);
        assert.equal(rows.length, 13);
        for (const row of rows) {
          assert.equal(row.arch, "arm64");
          assert.equal(row.length, 1048576);
          assert.equal(row.inputSha256, inputHash);
          assert.deepEqual(row.moduleSha256, i
            ? [moduleHash[variant], moduleHash.plain] : [moduleHash.plain, moduleHash[variant]]);
          assert.deepEqual(row.bufferPhases, [phase, phase]);
          assert.equal(row.samples.length, 9);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
        }
        return new Map(rows.map(row => [row.name, row]));
      });
      assert.deepEqual([...pair[0].keys()].sort(), [...pair[1].keys()].sort());
      const kernels = [...pair[0].keys()].map(name => ({
        name,
        ratio: Math.sqrt(pair[0].get(name).median / pair[1].get(name).median),
      }));
      const geometricMean = Math.exp(kernels.reduce((sum, row) => sum + Math.log(row.ratio), 0) / kernels.length);
      console.log(JSON.stringify({ runtime, phase, variant, geometricMean, kernels }));
    }
  }
}
