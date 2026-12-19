import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/byte-stride";
const input = process.argv[3] ?? "build/twitter.min.json";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = hash(input);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const read = name => readFileSync(join(root, "results", name), "utf8").trim().split("\n").map(JSON.parse);

for (const [target, runtime, engine, prefix, modulePrefix] of [
  ["arm64", "node", "V8", "node", "arm64"],
  ["arm64", "bun", "JavaScriptCore", "bun", "arm64-jsc"],
  ["x64", "node", "V8", "x64-node", "x64"],
]) {
  const control = hash(join(root, `${modulePrefix}-control.wasm`));
  const auto = hash(join(root, `${modulePrefix}-auto.wasm`));
  for (const placement of ["separate", "alias"]) {
    const forward = read(`${prefix}-${placement}-forward.jsonl`);
    const reverse = read(`${prefix}-${placement}-reverse.jsonl`);
    assert.deepEqual(forward.map(row => row.name), ["countedLuma", "byteLuma", "byteFloat"]);
    assert.deepEqual(reverse.map(row => row.name), forward.map(row => row.name));
    for (let i = 0; i < forward.length; i++) {
      const a = forward[i], b = reverse[i];
      for (const row of [a, b]) {
        assert.equal(row.arch, target);
        assert.equal(row.engine, engine);
        assert.equal(row.length, 1048576);
        assert.equal(row.placement, placement);
        assert.equal(row.callsPerRound, 16);
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.samples.length, 9);
      }
      assert.deepEqual(a.moduleSha256, [control, auto]);
      assert.deepEqual(b.moduleSha256, [auto, control]);
      const rate = (forwardColumn, reverseColumn) =>
        16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
          median(b.samples.map(sample => sample[reverseColumn])));
      const baseline = rate(0, 1), optimized = rate(1, 0);
      console.log(JSON.stringify({ target, runtime, placement, name: a.name,
        baselineMiBs: Math.round(baseline), optimizedMiBs: Math.round(optimized),
        speedup: +(optimized / baseline).toFixed(3) }));
    }
  }
}
