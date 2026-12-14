import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const [dir, stem, suite] = process.argv.slice(2);
assert.ok(dir && stem && (suite === undefined || ["scalar-portable", "batch-tree", "batch-partial", "batch-partial-boundary", "batch-three", "batch-parents", "batch-pair", "batch-pair-tail", "batch-remainder", "batch-remainder-default"].includes(suite)),
  "usage: report.mjs WASM_DIR RECEIPT_PATH_WITHOUT_ORDER [scalar-portable|batch-tree|batch-partial|batch-partial-boundary|batch-three|batch-parents|batch-pair|batch-pair-tail|batch-remainder|batch-remainder-default]");
const remainderDefault = suite === "batch-remainder-default";
const sizes = suite === "batch-remainder" || remainderDefault ? [4096, 4097, 4608, 5119, 5120, 5121, 5632, 6144, 6145, 8193, 9216, 13312, 60416, 65536, 1048576] :
  suite === "batch-pair-tail" ? [1024, 1025, 1088, 1152, 1280, 1408, 1536, 1664, 1792, 1920, 1984, 2047,
  2048, 2049, 3072, 4096, 65536, 1048576] :
  suite === "batch-pair" ? [1024, 1536, 2047, 2048, 2049, 3072, 4096, 5120, 6144, 65536, 1048576] :
  suite === "batch-parents" ? [3072, 3073, 4095, 4096, 8191, 8192, 8193, 65536, 1048576] :
  suite === "batch-three" ? [2048, 2049, 2560, 3072, 3073, 6145, 7168, 7169, 15360, 64512, 65536, 1048576] :
  suite === "batch-partial-boundary" ? [64, 1024, 2047, 2048, 2049, 3071, 3072, 3073, 4095, 4096, 8191, 8192, 65536, 1048576] :
  suite === "batch-partial" ? [3073, 3584, 4095, 4096, 7679, 8191, 8192, 8193, 12287, 65535, 1048575] :
  suite === "batch-tree" ? [4096, 8191, 8192, 8193, 12288, 16384, 20480, 65536, 1048576] :
  suite === "scalar-portable" ? [65536, 1048576] :
  [64, 1024, 2048, 4096, 65536, 1048576];
if (remainderDefault) sizes.push(66560, 1048576 - 3072);
function read(order) {
  const file = stem + "-" + order + ".jsonl";
  const bytes = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
  const rows = bytes.toString().trim().split("\n").map(JSON.parse);
  const byProfile = new Map();
  for (const row of rows) {
    const { name, size, calls, sha256, samplesNS, samples, median, medianNS } = row;
    assert.equal(row.order, order);
    assert.ok(sizes.includes(size));
    if (suite === "scalar-portable") {
      assert.ok(row.arch === "arm64" || row.arch === "amd64" || row.arch === "x64");
      assert.equal(calls, 2097152 / size);
    } else if (suite === "batch-parents") {
      const quota = (2 * 1024 * 1024) / size;
      assert.equal(calls, Math.min(8192, samplesNS ? Math.floor(quota) : Math.ceil(quota)));
    } else if (suite === "batch-tree" && !samplesNS) {
      const quota = Math.min(8192, (2 * 1024 * 1024) / size);
      // The first JS captures recorded the quota before the loop rounded up.
      assert.ok(calls === quota || calls === Math.ceil(quota));
    } else {
      assert.ok(Number.isInteger(calls) && calls > 0);
    }
    const observed = createHash("sha256").update(readFileSync(resolve(dir, name + ".wasm"))).digest("hex");
    assert.equal(sha256, observed, name);
    const durations = (samplesNS ?? samples).slice().sort((a, b) => a - b);
    assert.equal(durations.length, 9);
    assert.ok(durations.every(x => Number.isFinite(x) && x > 0));
    assert.equal(medianNS ?? median, durations[4]);
    const key = size + " " + name;
    assert.ok(!byProfile.has(key), key);
    byProfile.set(key, Math.ceil(calls) * size / 1048576 * (samplesNS ? 1e9 : 1e3) / durations[4]);
  }
  return byProfile;
}
const forward = read("forward");
const reverse = read("reverse");
assert.deepEqual(new Set(forward.keys()), new Set(reverse.keys()));
if (suite === "scalar-portable") {
  const profiles = ["plain-simd", "upstream-swar", "packed-control", "portable-default", "portable-local"];
  assert.deepEqual(new Set(forward.keys()), new Set(sizes.flatMap(size => profiles.map(profile => size + " " + profile))));
} else if (suite) {
  const mode = suite === "batch-three" ? "three" : suite === "batch-tree" ? "tree" : "partial";
  const candidates = remainderDefault ? ["hand-remainder", "remainder-auto"] :
    suite === "batch-remainder" ? ["hand-remainder", "remainder-scalar", "remainder-mixed"] :
    suite === "batch-parents" ? ["parent-pair", "parent-columns"] :
    suite === "batch-pair" ? ["hand-pair", "auto-pair", "pair-exact", "pair-packed"] :
    suite === "batch-pair-tail" ? ["hand-pair", "tail-prefix", "tail-suffix"] : ["hand-" + mode, "auto-" + mode];
  const profiles = ["plain-simd", "upstream-swar", "target-control", ...candidates];
  assert.deepEqual(new Set(forward.keys()), new Set(sizes.flatMap(size => profiles.map(profile => size + " " + profile))));
}
for (const [key, speed] of forward)
  console.log(key, Math.sqrt(speed * reverse.get(key)).toFixed(2));
