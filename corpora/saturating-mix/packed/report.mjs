import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, input, results, prefix = "", runWago, streamSize, experiment] = process.argv.slice(2);
const streaming = streamSize !== undefined;
const adaptive = experiment === "adaptive" || experiment === "indexed";
const units = experiment === "units";
const mantissa = experiment === "mantissa";
const indexedX64 = experiment === "indexed-x64";
const nativeIndexed = experiment === "native-indexed";
const splitStream = experiment === "split";
const multiplyMask = experiment === "multiply-mask";
const bufferPhase = mantissa || indexedX64 || nativeIndexed || splitStream || multiplyMask
  ? Number(process.env.AS_SIMD_SAT_PHASE ?? 0) : undefined;
const size = streaming ? Number(streamSize) : 65536;
const modes = adaptive ? ["plain", "adaptive", "plain-adaptive"] : units ? ["plain", "vector", "bound", "hybrid"] :
  mantissa ? ["plain", "bound", "hybrid", "mantissa"] :
  indexedX64 ? ["plain", "ordered", "bound", "staged"] :
  nativeIndexed ? ["plain", "cursor", "compact", "staged", "pipeline"] :
  splitStream ? ["plain", "split-word", "split-staged", "split-pair", "split-wide"] :
  multiplyMask ? ["plain", "bound", "multiply-mask", "multiply-mask-wide", "multiply-mask-word"] :
  streaming ? ["plain", "predicted", "pair", "quad", "carry", "always"] :
  ["plain", "mask", "subtract", "predicted", "auto", "branch"];
const moduleRoot = process.env.AS_SIMD_SAT_MODULE_ROOT ??
  (adaptive || units || mantissa || indexedX64 || nativeIndexed || splitStream || multiplyMask ? "build/packed-saturation-stream-" + experiment :
    streaming ? "build/packed-saturation-stream" : "build/packed-saturation");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const hashes = (engine, mode) =>
  hash(readFileSync(join(moduleRoot, arch + "-" + engine, mode + ".wasm")));
const read = name => {
  const file = join(results, prefix + name + ".jsonl");
  const bytes = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
  return bytes.toString().trim().split("\n").map(JSON.parse);
};
const paired = (a, b) => Math.sqrt(a * b).toFixed(2);
const orders = ["forward", "reverse"];
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.slice().sort((a, b) => a - b)[4];
}
for (const stem of ["tone", "loud", "noise"]) {
  const native = join(results, prefix + `node-plain-${stem}-forward.jsonl`);
  if (stem === "noise" && !existsSync(native) && !existsSync(native + ".gz")) continue;
  const inputHash = hash(readFileSync(join(input, stem + ".pcm")));
  for (const [engine, profile] of [["node", "v8"], ["bun", "jsc"]]) {
    const comparisons = [...modes];
    const split = join(results, prefix + `${engine}-split-${stem}-forward.jsonl`);
    if (existsSync(split) || existsSync(split + ".gz")) comparisons.push("split", "split-control");
    const store = join(results, prefix + `${engine}-store-${stem}-forward.jsonl`);
    if (existsSync(store) || existsSync(store + ".gz")) comparisons.push("store", "store-branch");
    for (const mode of comparisons) {
      const [a, b] = orders.map(order => read(`${engine}-${mode}-${stem}-${order}`));
      const baseline = mode === "plain-adaptive" ? "plain" : mode === "split" ? "auto" : mode === "store-branch" ? "branch" : "control";
      const candidate = mode === "plain-adaptive" ? "adaptive" : mode === "split-control" ? "split" : mode === "store-branch" ? "store" : mode;
      assert.equal(a.length, 4);
      assert.equal(b.length, 4);
      for (const forward of a) {
        const reverse = b.find(row => row.name === forward.name);
        for (const [i, row] of [forward, reverse].entries()) {
          assert.ok(row);
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.arch, arch);
          assert.equal(row.engine, profile === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.length, size);
          if (bufferPhase !== undefined) assert.deepEqual(row.bufferPhases, [bufferPhase, bufferPhase]);
          assert.equal(row.callsPerRound, streaming ? 4194304 / size : 256);
          const files = [hashes(profile, baseline), hashes(profile, candidate)];
          assert.deepEqual(row.moduleSha256, i ? files.reverse() : files);
          assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
        }
        const rate = (r, i) => 1000 * r.length * r.callsPerRound / 1048576 / median(r.samples.map(x => x[i]));
        console.log(engine, stem, forward.name, mode, paired(rate(forward, 0), rate(reverse, 1)),
          paired(rate(forward, 1), rate(reverse, 0)));
      }
    }
  }
  if (runWago !== "wago") continue;
  const [a, b] = orders.map(order => read(`wago-${stem}-${order}`));
  const keys = rows => new Set(rows.map(row => `${row.kernel}/${row.name}`));
  if (streaming) {
    const profiles = adaptive ? ["plain", "control", "adaptive"] :
      splitStream ? ["plain", "control", "split-word", "split-staged"] : [...modes, "control"];
    if (units) profiles.push("wago-adaptive");
    const expected = new Set(["mix16", "difference16", "mix8", "difference8"]
      .flatMap(kernel => profiles.map(profile => `${kernel}/${profile}`)));
    assert.deepEqual(keys(a), expected);
  }
  assert.equal(keys(a).size, a.length);
  assert.equal(keys(b).size, b.length);
  assert.deepEqual(keys(a), keys(b));
  for (const forward of a) {
    const reverse = b.find(row => row.kernel === forward.kernel && row.name === forward.name);
    for (const [i, row] of [forward, reverse].entries()) {
      assert.ok(row);
      assert.equal(row.order, orders[i]);
      assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
      assert.equal(row.size, size);
      if (bufferPhase !== undefined) assert.equal(row.bufferPhase, bufferPhase);
      assert.equal(row.calls, streaming ? 4194304 / size : 512);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.sha256, hashes("wago", row.name));
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    const rate = row => 1e9 * row.size * row.calls / 1048576 / row.medianNS;
    console.log("wago", stem, forward.kernel, forward.name, paired(rate(forward), rate(reverse)));
  }
}
