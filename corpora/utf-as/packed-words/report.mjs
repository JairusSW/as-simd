import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { fixtures } from "../validator/inputs.mjs";

const [dir, inputDir, receipts, suite = "fallback"] = process.argv.slice(2);
assert.ok(["fallback", "tuning", "adaptive", "native", "ascii", "ascii-recovery", "ascii-width", "prefix", "nibbles", "nibble-parity", "lookback", "classify", "fixed", "fixed-entry", "fixed-entry-call", "latin-entry", "chunk-carry", "two-byte", "two-byte-entry", "page-edge"].includes(suite));
const input = new Map(fixtures(inputDir));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = name => {
  const raw = readFileSync(join(receipts, name));
  return (name.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8").trim()
    .split("\n").map(JSON.parse);
};
const profiles = suite === "tuning"
  ? ["plain", "library", "sparse", "wide", "edge", "short", "resume", "carry", "pairs"]
  : suite === "adaptive"
    ? ["plain", "library", "sparse", "wide", "short", "pairs", "adaptive", "adaptive-short"]
    : suite === "prefix" ? ["plain", "library", "prefix-control", "prefix-fused"]
    : suite === "lookback" ? ["plain", "library", "lookback-control", "lookback2", "lookback3", "upper-pair"]
    : suite === "classify" ? ["plain", "lookback-control", "lookback2", "lookback3", "upper-pair", "classify"]
    : ["plain", "library", "direct", "words", "grouped", "sparse", "wide"];
const roundBytes = suite === "fallback" ? 1048576 : suite === "chunk-carry" ? 33554432 : 16777216;
let pairs = 0;
for (const file of readdirSync(receipts)) {
  const match = /^(arm64|x64)-(node|bun|wago)-forward\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  pairs++;
  const [, arch, engine] = match;
  const hint = { node: "v8", bun: "jsc", wago: "wago" }[engine];
  const flavors = suite === "ascii"
    ? [`${arch}-plain`, ...["current", "offset4", "adjacent2", "adjacent4", "adaptive4"]
      .map(profile => `${arch}-${hint}-${profile}`)]
    : suite === "ascii-recovery"
    ? [`${arch}-plain`, ...["previous", "recover2", "recover4", "recheck4", "adaptive-recovery"]
      .map(profile => `${arch}-${hint}-${profile}`)]
    : suite === "ascii-width"
    ? [`${arch}-plain`, ...["previous", "default", "offset8", "offset16", "boolean4", "boolean8"]
      .map(profile => `${arch}-${hint}-${profile}`)]
    : suite === "chunk-carry" ? [`${arch}-plain`, `${arch}-${hint}-carry-off`, `${arch}-${hint}`]
    : suite === "page-edge" ? [`${arch}-${hint}-prior`, `${arch}-${hint}-bounded`]
    : suite === "native"
    ? [`${arch}-plain`, `${arch}-current-${hint}`, ...[
      "off", "clean2", "clean4", "offset4", "merged", "merged2", "mergedOffset4",
    ].map(profile => `${arch}-${hint}-${profile}`)]
    : suite === "nibbles" || suite === "nibble-parity"
    ? [`${arch}-plain`, ...["current", "shared-nibbles", "shared-lookup",
      ...(suite === "nibble-parity" ? ["handwritten-nibbles", "handwritten-lookup"] : []),
    ].map(profile => `${arch}-${hint}-${profile}`)]
    : suite === "fixed"
    ? [`${arch}-plain`, `${arch}-${hint}-current`, `${arch}-${hint}-fixed`, `${arch}-${hint}-latin`]
    : suite === "fixed-entry"
    ? [`${arch}-plain`, `${arch}-${hint}-current`, `${arch}-${hint}-entry`]
    : suite === "fixed-entry-call"
    ? [`${arch}-plain`, `${arch}-${hint}-current`, `${arch}-${hint}-entry-call`]
    : suite === "latin-entry"
    ? [`${arch}-plain`, `${arch}-${hint}-current`, `${arch}-${hint}-latin-entry`]
    : suite === "two-byte" || suite === "two-byte-entry"
    ? [`${arch}-plain`, `${arch}-${hint}-current`, `${arch}-${hint}-${suite}`]
    : profiles.map(profile => arch + "-" + profile);
  const hashes = new Map(flavors.map(profile =>
    [profile, hash(readFileSync(join(dir, profile + ".wasm")))]));
  const keys = [...input.keys()].flatMap(name => flavors.map(profile => `${name}/${profile}`)).sort();
  const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
  for (const rows of [forward, reverse])
    assert.deepEqual(rows.map(row => `${row.name}/${row.profile}`).sort(), keys, file);
  for (const a of forward) {
    const b = reverse.find(row => row.name === a.name && row.profile === a.profile);
    const bytes = input.get(a.name);
    const clock = engine === "wago" ? 1e9 : 1000;
    const durations = [];
    for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
      assert.equal(row.order, order);
      assert.equal(row.arch, engine === "wago" && arch === "x64" ? "amd64" : arch);
      assert.equal(row.length, bytes.length);
      assert.equal(row.calls, Math.ceil(roundBytes / bytes.length));
      assert.equal(row.inputSha256, hash(bytes));
      assert.equal(row.moduleSha256, hashes.get(row.profile));
      if (engine === "wago")
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      const samples = row.samplesNS ?? row.samples;
      assert.equal(samples.length, 9);
      assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
      const median = samples.toSorted((x, y) => x - y)[4];
      assert.equal(row.medianNS ?? row.median, median);
      durations.push(median);
    }
    const rate = a.length * a.calls * clock / (1048576 * Math.sqrt(durations[0] * durations[1]));
    console.log(JSON.stringify({ arch, engine, name: a.name, profile: a.profile, rate }));
  }
}
assert.ok(pairs, "No validator timing pairs found.");
