import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { fixtures } from "../validator/inputs.mjs";

const [dir, inputDir, receipts] = process.argv.slice(2);
const input = new Map(fixtures(inputDir));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = name => {
  const raw = readFileSync(join(receipts, name));
  return (name.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8").trim()
    .split("\n").map(JSON.parse);
};
const profileNames = ["control", "automatic", "byte-signed", "merged", "merged-dense", "eager"];
let pairs = 0;
for (const file of readdirSync(receipts)) {
  const erasure = /^(arm64|x64)-erasure-(arithmetic|lookup)-(node|bun)-forward\.jsonl(?:\.gz)?$/.exec(file);
  if (erasure) {
    pairs++;
    const [, arch, form, engine] = erasure;
    const hint = engine === "bun" ? "jsc" : "v8";
    const binaryHashes = ["control", "narrow"].map(profile =>
      hash(readFileSync(join(dir, `${arch}-${hint}-erasure-${form}-${profile}.wasm`))));
    const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
    const median = samples => {
      assert.equal(samples.length, 9);
      assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
      return samples.toSorted((a, b) => a - b)[4];
    };
    assert.equal(forward.length, 1);
    assert.equal(reverse.length, 1);
    const [a] = forward, [b] = reverse;
    for (const [row, hashes] of [[a, binaryHashes], [b, binaryHashes.toReversed()]]) {
      assert.equal(row.name, "recoverTwo");
      assert.equal(row.inputSha256, hash(input.get("twitter")));
      assert.deepEqual(row.moduleSha256, hashes);
      assert.equal(row.length, 65536);
      assert.equal(row.callsPerRound, 2048);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    const rates = [0, 1].map(i => Math.round(a.length * a.callsPerRound * 1000 /
      (1048576 * Math.sqrt(median(a.samples.map(pair => pair[i])) *
        median(b.samples.map(pair => pair[1 - i]))))));
    console.log(JSON.stringify({ arch, suite: "erasure", engine, form, rates,
      speedup: Math.sqrt(a.median / b.median) }));
    continue;
  }
  const match = /^(arm64|x64)-(all|shifts|transitions)-(node|bun|wago)-forward\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  pairs++;
  const [, arch, suite, engine] = match;
  const hint = { node: "v8", bun: "jsc", wago: "wago" }[engine];
  const modes = suite === "all" ? profileNames : suite === "transitions"
    ? ["control", "automatic", "transitions", "merged", "merged-dense"]
    : ["control", "byte", "byte-signed"];
  const variants = modes
    .map(profile => [arch, hint, profile].join("-"));
  if (suite !== "shifts") variants.unshift(arch + "-plain");
  const hashes = new Map(variants.map(profile =>
    [profile, hash(readFileSync(join(dir, profile + ".wasm")))]));
  const keys = [...input.keys()].flatMap(name => variants.map(profile => `${name}/${profile}`)).sort();
  const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
  for (const rows of [forward, reverse])
    assert.deepEqual(rows.map(row => `${row.name}/${row.profile}`).sort(), keys, file);
  for (const a of forward) {
    const b = reverse.find(row => row.name === a.name && row.profile === a.profile);
    const bytes = input.get(a.name);
    const clock = engine === "wago" ? 1e9 : 1000;
    const times = [];
    for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
      assert.equal(row.order, order);
      assert.equal(row.arch, engine === "wago" && arch === "x64" ? "amd64" : arch);
      assert.equal(row.length, bytes.length);
      assert.equal(row.calls, Math.ceil(33554432 / bytes.length));
      assert.equal(row.inputSha256, hash(bytes));
      assert.equal(row.moduleSha256, hashes.get(row.profile));
      if (engine === "wago")
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      const values = row.samplesNS ?? row.samples;
      assert.equal(values.length, 9);
      assert.ok(values.every(n => Number.isFinite(n) && n > 0));
      const median = values.toSorted((a, b) => a - b)[4];
      assert.equal(row.medianNS ?? row.median, median);
      times.push(median);
    }
    const rate = Math.round(a.length * a.calls * clock / (1048576 * Math.sqrt(times[0] * times[1])));
    console.log(JSON.stringify({ arch, suite, engine, name: a.name, profile: a.profile, rate }));
  }
}
assert.ok(pairs, "No timing pairs found.");
