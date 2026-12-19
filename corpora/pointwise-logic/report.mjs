import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = "build/pointwise-logic";
const archive = "corpora/pointwise-logic/results/selection/samples.tar.gz";
const manifest = JSON.parse(readFileSync("corpora/pointwise-logic/results/selection/manifest.json"));
const kernels = ["xor3", "or3", "and3", "and_or", "xor_or", "andnot_xor", "bitselect"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(readFileSync(archive)), manifest.samplesSha256);
assert.equal(hash(readFileSync("corpora/pointwise-logic/index.ts")), manifest.sourceSha256);
assert.equal(hash(readFileSync(`${root}/twitter.min.json`)), manifest.inputSha256);
for (const [name, expected] of Object.entries(manifest.modules))
  assert.equal(hash(readFileSync(`${root}/${name}.wasm`)), expected, name);

const dir = mkdtempSync(join(tmpdir(), "as-simd-logic-"));
try {
  execFileSync("tar", ["-xzf", archive, "-C", dir]);
  for (const [suite, engine, moduleDir, label] of [
    ["arm64-portable", "node", "portable", "M4 V8 portable"],
    ["arm64-portable", "bun", "portable", "M4 JSC portable"],
    ["arm64-v8", "js", "arm64-v8", "M4 V8 speed"],
    ["arm64-jsc", "js", "arm64-jsc", "M4 JSC speed"],
    ["arm64-wago", "wago", "arm64-wago", "M4 Wago speed"],
    ["x64-portable", "node", "portable", "Ryzen V8 portable"],
    ["x64-portable", "bun", "portable", "Ryzen JSC portable"],
    ["x64-portable", "wago", "portable", "Ryzen Wago portable"],
  ]) {
    const ratios = new Map(kernels.map(name => [name, []]));
    const hashes = ["control", "word"].map(p => manifest.modules[`${moduleDir}/${p}`]);
    for (const order of ["forward", "reverse"]) {
      const stem = suite.startsWith("arm64-") && suite !== "arm64-portable" ? order : `${engine}-${order}`;
      const receipts = readFileSync(join(dir, suite, `${stem}.jsonl`), "utf8").trim().split("\n").map(JSON.parse);
      if (engine === "wago") {
        assert.equal(receipts.length, kernels.length * 2);
        for (const receipt of receipts) {
          assert.ok(ratios.has(receipt.kernel));
          assert.equal(receipt.sha256, manifest.modules[`${moduleDir}/${receipt.name}`]);
          assert.equal(receipt.inputSha256, manifest.inputSha256);
          assert.equal(receipt.wagoRevision, manifest.wagoRevision);
          assert.equal(receipt.size, 1048576);
          assert.equal(receipt.calls, 32);
        }
        for (const name of kernels) {
          const pair = Object.fromEntries(receipts.filter(x => x.kernel === name).map(x => [x.name, x.medianNS]));
          assert.deepEqual(Object.keys(pair).sort(), ["control", "word"]);
          ratios.get(name).push(pair.control / pair.word);
        }
      } else {
        assert.equal(receipts.length, kernels.length);
        for (const receipt of receipts) {
          assert.ok(ratios.has(receipt.name));
          assert.deepEqual(receipt.moduleSha256, order === "forward" ? hashes : hashes.toReversed());
          assert.equal(receipt.inputSha256, manifest.inputSha256);
          assert.equal(receipt.length, 1048576);
          for (const [first, second] of receipt.samples)
            ratios.get(receipt.name).push(order === "forward" ? first / second : second / first);
        }
      }
    }
    const perKernel = Object.fromEntries(kernels.map(name => {
      const values = ratios.get(name);
      assert.equal(values.length, engine === "wago" ? 2 : 18);
      return [name, Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length)];
    }));
    const mean = Math.exp(Object.values(perKernel).reduce((sum, value) => sum + Math.log(value), 0) / kernels.length);
    console.log(`${label}: ${mean.toFixed(3)}x GM; ${kernels.map(name => `${name} ${perKernel[name].toFixed(3)}x`).join(", ")}`);
  }
  for (const [suite, label, moduleDir, profile, sizes] of [
    ["arm64-wago-short", "M4 forced", "arm64-wago", "word", [1024, 16384, 65536, 131072, 262144, 524288]],
    ["arm64-wago-short", "M4 automatic", "arm64-wago", "auto", [1024, 16384, 65536, 524288, 1048576]],
    ["x64-wago-short", "Ryzen forced", "portable", "word", [1024, 16384, 65536, 262144, 524288]],
  ]) for (const size of sizes) {
    const pairRatios = new Map(kernels.map(name => [name, []]));
    for (const order of ["forward", "reverse"]) {
      const file = join(dir, suite, `${profile === "auto" ? "auto" : "forced"}-${size}-${order}.jsonl`);
      const receipts = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
      assert.equal(receipts.length, kernels.length * 2);
      for (const receipt of receipts) {
        assert.ok(pairRatios.has(receipt.kernel));
        assert.equal(receipt.sha256, manifest.modules[`${moduleDir}/${receipt.name === "word" ? profile : "control"}`]);
        assert.equal(receipt.inputSha256, manifest.inputSha256);
        assert.equal(receipt.wagoRevision, manifest.wagoRevision);
        assert.equal(receipt.size, size);
        assert.equal(receipt.calls, 33554432 / size);
      }
      for (const name of kernels) {
        const pair = Object.fromEntries(receipts.filter(x => x.kernel === name).map(x => [x.name, x.medianNS]));
        assert.deepEqual(Object.keys(pair).sort(), ["control", "word"]);
        pairRatios.get(name).push(pair.control / pair.word);
      }
    }
    const ratios = kernels.map(name => {
      const [forward, reverse] = pairRatios.get(name);
      return Math.sqrt(forward * reverse);
    });
    const mean = Math.exp(ratios.reduce((sum, value) => sum + Math.log(value), 0) / ratios.length);
    console.log(`${label} ${size} bytes: ${mean.toFixed(3)}x GM`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
