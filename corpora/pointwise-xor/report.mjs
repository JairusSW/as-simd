import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = "build/pointwise-xor";
const archive = "corpora/pointwise-xor/results/selection/samples.tar.gz";
const manifest = JSON.parse(readFileSync("corpora/pointwise-xor/results/selection/manifest.json"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(readFileSync(archive)), manifest.samplesSha256);
assert.equal(hash(readFileSync("corpora/pointwise-xor/index.ts")), manifest.sourceSha256);
assert.equal(hash(readFileSync(`${root}/twitter.min.json`)), manifest.inputSha256);
for (const [name, expected] of Object.entries(manifest.modules))
  assert.equal(hash(readFileSync(`${root}/${name}.wasm`)), expected, name);

const dir = mkdtempSync(join(tmpdir(), "as-simd-xor-"));
try {
  execFileSync("tar", ["-xzf", archive, "-C", dir]);
  for (const [suite, engine, moduleDir, label] of [
    ["arm64-portable", "node", "portable", "M4 V8 portable"],
    ["arm64-portable", "bun", "portable", "M4 JSC portable"],
    ["arm64-portable", "wago", "portable", "M4 Wago portable"],
    ["arm64-v8", "js", "arm64-v8", "M4 V8 speed"],
    ["arm64-jsc", "js", "arm64-jsc", "M4 JSC speed"],
    ["arm64-wago", "wago", "arm64-wago", "M4 Wago speed"],
    ["x64-portable", "node", "portable", "Ryzen V8 portable"],
    ["x64-portable", "bun", "portable", "Ryzen JSC portable"],
    ["x64-portable", "wago", "portable", "Ryzen Wago portable"],
    ["x64-jsc-4m", "bun-4m", "portable", "Ryzen JSC 4 MiB"],
  ]) {
    const times = [];
    const hashes = ["control", "word"].map(p => manifest.modules[`${moduleDir}/${p}`]);
    for (const order of ["forward", "reverse"]) {
      const stem = suite.startsWith("arm64-") && suite !== "arm64-portable" ? order : `${engine}-${order}`;
      const file = join(dir, suite, `${stem}.jsonl`);
      const receipts = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
      if (engine === "wago") {
        assert.deepEqual(receipts.map(x => x.name), order === "forward" ? ["control", "word"] : ["word", "control"]);
        for (const receipt of receipts) {
          assert.equal(receipt.sha256, manifest.modules[`${moduleDir}/${receipt.name}`]);
          assert.equal(receipt.inputSha256, manifest.inputSha256);
          assert.equal(receipt.wagoRevision, manifest.wagoRevision);
          assert.equal(receipt.size, 1048576);
          assert.equal(receipt.calls, 32);
        }
        const byName = Object.fromEntries(receipts.map(x => [x.name, x.medianNS]));
        times.push(byName.control / byName.word);
      } else {
        assert.equal(receipts.length, 1);
        const receipt = receipts[0];
        assert.deepEqual(receipt.moduleSha256, order === "forward" ? hashes : hashes.toReversed());
        assert.equal(receipt.inputSha256, manifest.inputSha256);
        assert.equal(receipt.length, suite === "x64-jsc-4m" ? 4194304 : 1048576);
        for (const [first, second] of receipt.samples)
          times.push(order === "forward" ? first / second : second / first);
      }
    }
    const ratio = Math.exp(times.reduce((sum, value) => sum + Math.log(value), 0) / times.length);
    console.log(`${label}: ${ratio.toFixed(3)}x control (${times.length} paired ratios)`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
