import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/map-direct-index";
const input = process.argv[3] ?? "build/twitter.min.json";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputHash = hash(input);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const read = path => readFileSync(join(root, "results", path), "utf8").trim().split("\n").map(JSON.parse);
for (const [runtime, engine, label] of [["node", "v8", "V8"], ["bun", "jsc", "JavaScriptCore"]]) {
  const control = hash(join(root, `arm64-${engine}-control-direct.wasm`));
  const auto = hash(join(root, `arm64-${engine}-auto-direct.wasm`));
  for (const placement of ["separate", "alias"]) {
    const forward = read(`${runtime}-${placement}-forward.jsonl`);
    const reverse = read(`${runtime}-${placement}-reverse.jsonl`);
    assert.deepEqual(forward.map(row => row.name), ["pcmMixChain", "lumaMaskChain", "floatBlendChain"]);
    assert.deepEqual(reverse.map(row => row.name), forward.map(row => row.name));
    for (let i = 0; i < forward.length; i++) {
      const a = forward[i], b = reverse[i];
      for (const row of [a, b]) {
        assert.equal(row.arch, "arm64");
        assert.equal(row.engine, label);
        assert.equal(row.length, 1048576);
        assert.equal(row.callsPerRound, 16);
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.outputAlias, placement === "alias" ? "first-input" : undefined);
        assert.equal(row.samples.length, 9);
      }
      assert.deepEqual(a.moduleSha256, [control, auto]);
      assert.deepEqual(b.moduleSha256, [auto, control]);
      const rate = (forwardColumn, reverseColumn) =>
        16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
          median(b.samples.map(sample => sample[reverseColumn])));
      const baseline = rate(0, 1), optimized = rate(1, 0);
      console.log(JSON.stringify({ runtime: engine, placement, name: a.name,
        baselineMiBs: Math.round(baseline), optimizedMiBs: Math.round(optimized),
        speedup: +(optimized / baseline).toFixed(3) }));
    }
    const sourceForward = read(`${runtime}-${placement}-source-forward.jsonl`);
    const sourceReverse = read(`${runtime}-${placement}-source-reverse.jsonl`);
    const named = hash(join(root, `arm64-${engine}-auto-named.wasm`));
    assert.deepEqual(sourceForward.map(row => row.name), forward.map(row => row.name));
    assert.deepEqual(sourceReverse.map(row => row.name), forward.map(row => row.name));
    for (let i = 0; i < sourceForward.length; i++) {
      const a = sourceForward[i], b = sourceReverse[i];
      assert.deepEqual(a.moduleSha256, [named, auto]);
      assert.deepEqual(b.moduleSha256, [auto, named]);
      assert.equal(a.inputSha256, inputHash);
      assert.equal(b.inputSha256, inputHash);
      assert.equal(a.samples.length, 9);
      assert.equal(b.samples.length, 9);
      const rate = (forwardColumn, reverseColumn) =>
        16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
          median(b.samples.map(sample => sample[reverseColumn])));
      const namedRate = rate(0, 1), directRate = rate(1, 0);
      console.log(JSON.stringify({ runtime: engine, placement, name: a.name,
        comparison: "direct/named", namedMiBs: Math.round(namedRate), directMiBs: Math.round(directRate),
        speedup: +(directRate / namedRate).toFixed(3) }));
    }
  }
}

if (existsSync(join(root, "results", "x64"))) {
  const control = hash(join(root, "x64-v8-control-direct.wasm"));
  const fused = hash(join(root, "x64-v8-forced-direct.wasm"));
  for (const placement of ["separate", "alias"]) {
    const forward = read(`x64/${placement}-forward.jsonl`);
    const reverse = read(`x64/${placement}-reverse.jsonl`);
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
      assert.deepEqual(a.moduleSha256, [control, fused]);
      assert.deepEqual(b.moduleSha256, [fused, control]);
      const rate = (forwardColumn, reverseColumn) =>
        16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
          median(b.samples.map(sample => sample[reverseColumn])));
      const baseline = rate(0, 1), optimized = rate(1, 0);
      console.log(JSON.stringify({ target: "x64", runtime: "v8", placement, name: a.name,
        baselineMiBs: Math.round(baseline), optimizedMiBs: Math.round(optimized),
        speedup: +(optimized / baseline).toFixed(3) }));
    }
  }
}
