import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [modules, input, receipts, suite] = process.argv.slice(2);
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(input);
const wasmHash = (target, name) => hash(join(modules, target, name + ".wasm"));
const rows = file => {
  const data = readFileSync(join(receipts, file));
  return (file.endsWith(".gz") ? gunzipSync(data) : data).toString("utf8").trim().split("\n").map(JSON.parse);
};
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const rate = (first, reverse, bytes, calls, clock) => bytes * calls * clock /
  (1048576 * Math.sqrt(first * reverse));
const kernels = suite === "structural-mask" ? ["countBrackets", "countBracketsOrQuotes"] : ["summarizeJson", "summarizeCsv"];
const wagoProfiles = suite === "structural-mask" ? ["plain", "control", "hand", "auto"] :
  suite === "words" ? ["plain", "direct", "fused", "batch", "packed", "fused-packed"] :
  suite === "word-hand" ? ["hand-words", "fused", "batch", "fused-packed"] :
    suite === "word-shared" ? ["hand-words", "batch", "fused-packed", "batch-shared", "pack-shared"] :
    suite === "table" ? ["plain", "hand-batch", "default", "table", "table-mixed"] :
      suite === "banks" ? ["plain", "hand-batch", "default", "banks2", "banks4", "short", "short-banks2"] :
      suite === "groups" ? ["plain", "hand-batch", "default", "sum2", "sum4"] :
      suite === "gp" ? ["plain", "hand-batch", "default", "batch-gp"] :
      ["plain", "control", "hand", "hand-mixed", "fused", "mixed", "batch"];

let count = 0;
for (const file of readdirSync(receipts)) {
  const match = /^(arm64|x64)-(v8|jsc|wago)(?:-(.+?))?-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  const [, arch, engine, profile, length] = match;
  const bytes = Number(length);
  const target = arch + "-" + engine;
  const forward = rows(file);
  const reverse = rows(file.replace("-forward-", "-reverse-"));
  const calls = 33554432 / bytes;
  assert.equal(forward.length, reverse.length);
  if (engine === "wago") {
    const profiles = profile === "batch-hand" ? ["hand-batch", "batch"] : wagoProfiles;
    const expected = kernels.flatMap(kernel => profiles.map(name => kernel + "/" + name)).sort();
    for (const batch of [forward, reverse]) {
      assert.deepEqual(batch.map(row => row.kernel + "/" + row.name).sort(), expected);
    }
    for (const a of forward) {
      const b = reverse.find(row => row.name === a.name && row.kernel === a.kernel);
      for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
        assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.sha256, wasmHash(target, row.name));
        assert.equal(row.order, order);
        assert.equal(row.size, bytes);
        assert.equal(row.calls, calls);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      console.log(JSON.stringify({ arch, engine, bytes, kernel: a.kernel, profile: a.name,
        rate: rate(a.medianNS, b.medianNS, bytes, calls, 1e9) }));
      count++;
    }
    continue;
  }

  const shared = /^(plain|hand-batch|batch)-share$/.exec(profile);
  const hashes = suite === "structural-mask" ? profile.split("-to-").map(name => wasmHash(target, name)) :
    shared ? [wasmHash(target, shared[1]), wasmHash(target, "batch-shared")] :
    profile === "batch-hand" ? [wasmHash(target, "hand-batch"), wasmHash(target, "batch")] :
    [wasmHash(target, ["table", "banks", "groups", "gp"].includes(suite) ? "default" : suite === "words" ? "direct" :
      suite?.startsWith("word-") ? "hand-words" : "plain"),
      wasmHash(target, profile)];
  for (const batch of [forward, reverse]) {
    assert.deepEqual(batch.map(row => row.name).sort(), [...kernels].sort());
  }
  for (const a of forward) {
    const b = reverse.find(row => row.name === a.name);
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(b.moduleSha256, hashes.toReversed());
    for (const row of [a, b]) {
      assert.equal(row.arch, arch);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.length, bytes);
      assert.equal(row.callsPerRound, calls);
      assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
      assert.equal(row.median, median(row.samples.map(([first, second]) => first / second)));
    }
    const throughput = j => rate(median(a.samples.map(sample => sample[j])),
      median(b.samples.map(sample => sample[1 - j])), bytes, calls, 1000);
    console.log(JSON.stringify({ arch, engine, bytes, kernel: a.name, profile, baseline: throughput(0),
      rate: throughput(1), speedup: Math.sqrt(a.median / b.median) }));
    count++;
  }
}
assert.ok(count, "no timing pairs found");
