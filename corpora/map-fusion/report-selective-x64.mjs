import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/map-direct-index";
const input = process.argv[3] ?? "build/twitter.min.json";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = hash(input);
const control = hash(join(root, "x64-v8-control-direct.wasm"));
const candidate = hash(join(root, "x64-v8-auto-direct.wasm"));
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const read = path => readFileSync(join(root, "results", "selective", path), "utf8")
  .trim().split("\n").map(JSON.parse);

for (const placement of ["separate", "alias"]) {
  const forward = read(`${placement}-forward.jsonl`);
  const reverse = read(`${placement}-reverse.jsonl`);
  assert.deepEqual(forward.map(row => row.name), ["pcmMixChain", "lumaMaskChain", "floatBlendChain"]);
  assert.deepEqual(reverse.map(row => row.name), forward.map(row => row.name));
  for (let i = 0; i < forward.length; i++) {
    const a = forward[i], b = reverse[i];
    for (const row of [a, b]) {
      assert.equal(row.arch, "x64");
      assert.equal(row.engine, "V8");
      assert.equal(row.length, 1048576);
      assert.equal(row.callsPerRound, 16);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.outputAlias, placement === "alias" ? "first-input" : undefined);
      assert.equal(row.samples.length, 9);
      assert.match(row.cpu, /5950X/);
    }
    assert.deepEqual(a.moduleSha256, [control, candidate]);
    assert.deepEqual(b.moduleSha256, [candidate, control]);
    const rate = (forwardColumn, reverseColumn) =>
      16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
        median(b.samples.map(sample => sample[reverseColumn])));
    const baseline = rate(0, 1), optimized = rate(1, 0);
    console.log(JSON.stringify({ target: "x64", runtime: "v8", placement, name: a.name,
      baselineMiBs: Math.round(baseline), optimizedMiBs: Math.round(optimized),
      speedup: +(optimized / baseline).toFixed(3) }));
  }
}
