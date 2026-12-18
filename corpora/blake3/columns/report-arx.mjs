import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [wasm, results] = process.argv.slice(2);
assert.ok(wasm && results, "usage: report-arx.mjs WASM_DIR RESULTS_DIR");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const modules = Object.fromEntries(["plain", "default"].map(name =>
  [name, hash(readFileSync(join(wasm, name + ".wasm")))]));
for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"]]) {
  const paired = new Map();
  let digest;
  let arch;
  for (const order of ["forward", "reverse"]) {
    const file = join(results, `arx-${runtime}-${order}.jsonl`);
    const rows = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(rows.map(row => row.name), order === "forward" ? ["plain", "default"] : ["default", "plain"]);
    for (const row of rows) {
      assert.ok(row.arch === "arm64" || row.arch === "x64");
      arch ??= row.arch;
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine);
      assert.equal(row.order, order);
      assert.equal(row.blocks, 4096);
      assert.equal(row.inputBytes, 64 * row.blocks);
      assert.equal(row.calls, 64);
      assert.equal(row.sha256, modules[row.name]);
      assert.equal(row.samples.length, 9);
      assert.ok(row.samples.every(sample => Number.isFinite(sample) && sample > 0));
      assert.equal(row.medianMS, row.samples.toSorted((a, b) => a - b)[4]);
      assert.match(row.digest, /^[a-f0-9]{64}$/);
      digest ??= row.digest;
      assert.equal(row.digest, digest);
      const rate = 1000 * row.inputBytes * row.calls / 1048576 / row.medianMS;
      paired.set(row.name, [...(paired.get(row.name) ?? []), rate]);
    }
  }
  const [plain, optimized] = ["plain", "default"].map(name => {
    const [forward, reverse] = paired.get(name);
    return Math.sqrt(forward * reverse);
  });
  console.log(JSON.stringify({ engine, arch, digest, plain, optimized, speedup: optimized / plain }));
}
