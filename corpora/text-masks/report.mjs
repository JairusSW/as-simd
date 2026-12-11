import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { fixtures } from "../utf-as/validator/inputs.mjs";

const [arch, payloadDir, receipts] = process.argv.slice(2);
assert.ok(arch === "x64" || arch === "arm64");
const builds = join("build", "text-masks", arch);
const inputs = new Map(fixtures(payloadDir));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = name => {
  const bytes = readFileSync(join(receipts, name));
  return (name.endsWith(".gz") ? gunzipSync(bytes) : bytes)
    .toString("utf8").trim().split("\n").map(JSON.parse);
};
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const moduleHash = name => hash(readFileSync(join(builds, name + ".wasm")));
const rate = (bytes, calls, clock, a, b) =>
  Math.round(bytes * calls * clock / (1048576 * Math.sqrt(a * b)));

let pairs = 0;
for (const file of readdirSync(receipts).filter(name => /-forward\.jsonl(?:\.gz)?$/.test(name))) {
  const scan = /^scan-(lazy|hand)-(node|bun)-forward\./.exec(file);
  if (scan) {
    const [, candidate, engine] = scan;
    const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
    assert.deepEqual(forward.map(row => row.length), [16, 48, 96, 160, 1024, 8192, 65536]);
    assert.deepEqual(forward.map(row => row.length), reverse.map(row => row.length));
    const hashPair = [moduleHash("scan-control"), moduleHash("scan-" + candidate)];
    for (const a of forward) {
      const b = reverse.find(row => row.length === a.length);
      const input = Buffer.from("a".repeat(65535) + '"', "utf16le");
      input.writeUInt16LE(34, a.length - 2);
      for (const [row, hashes] of [[a, hashPair], [b, hashPair.toReversed()]]) {
        assert.deepEqual(row.moduleSha256, hashes);
        assert.equal(row.inputSha256, hash(input));
        assert.equal(row.arch, arch);
        assert.equal(row.callsPerRound, a.callsPerRound);
        assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
      }
      const rates = [0, 1].map(i => rate(a.length, a.callsPerRound, 1000,
        median(a.samples.map(pair => pair[i])), median(b.samples.map(pair => pair[1 - i]))));
      const speedup = Math.sqrt(a.median / b.median);
      console.log(JSON.stringify({ suite: "scan", engine, length: a.length, candidate, rates, speedup }));
    }
    pairs++;
    continue;
  }
  const match = /^(utf|json)(?:-([a-z_]+)(?:-(predicate|lazy))?)?-(node|bun|wago)-forward\./.exec(file);
  assert.ok(match, file);
  const [, suite, model, candidate, engine] = match;
  const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
  pairs++;
  if (model && engine !== "wago") {
    assert.deepEqual(forward.map(row => row.phase), ["parse", "serialize"]);
    assert.deepEqual(forward.map(row => row.phase), reverse.map(row => row.phase));
    const hashes = [moduleHash(model + "-control"), moduleHash(model + "-" + candidate)];
    const bytes = inputs.get(model);
    for (const phase of ["parse", "serialize"]) {
      const a = forward.find(row => row.phase === phase);
      const b = reverse.find(row => row.phase === phase);
      for (const [row, modules] of [[a, hashes], [b, hashes.toReversed()]]) {
        assert.deepEqual(row.moduleSha256, modules);
        assert.equal(row.inputSha256, hash(bytes));
        assert.equal(row.arch, arch);
        assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
        assert.equal(a.calls, b.calls);
      }
      const rates = [0, 1].map(i => rate(bytes.length, a.calls, 1000,
        median(a.samples.map(pair => pair[i])), median(b.samples.map(pair => pair[1 - i]))));
      const speedup = Math.sqrt(a.median / b.median);
      console.log(JSON.stringify({ suite, engine, model, phase, candidate, rates, speedup }));
    }
    continue;
  }

  const profiles = model ? ["control", "predicate", "lazy"] :
    ["control", "boolean"].map(mode => "utf-" + ({ node: "v8", bun: "jsc", wago: "wago" })[engine] + "-" + mode);
  const keys = (model ? [model] : [...inputs.keys()])
    .flatMap(name => profiles.map(profile => name + "/" + profile)).sort();
  for (const rows of [forward, reverse])
    assert.deepEqual(rows.map(row => (row.name ?? row.model) + "/" + row.profile).sort(), keys);
  for (const a of forward) {
    const name = a.name ?? a.model;
    const b = reverse.find(row => (row.name ?? row.model) === name && row.profile === a.profile);
    const bytes = inputs.get(name);
    const binary = model ? model + "-" + a.profile : a.profile;
    for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
      assert.equal(row.moduleSha256 ?? row.sha256, moduleHash(binary));
      assert.equal(row.inputSha256, hash(bytes));
      assert.equal(row.length, bytes.length);
      assert.equal(row.order, order);
      assert.equal(a.calls, b.calls);
      assert.equal(row.arch, engine === "wago" && arch === "x64" ? "amd64" : arch);
      if (engine === "wago") {
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.medianNS, median(row.samplesNS));
      } else assert.equal(row.median, median(row.samples));
    }
    const throughput = engine === "wago"
      ? rate(bytes.length, a.calls, 1e9, median(a.samplesNS), median(b.samplesNS))
      : rate(bytes.length, a.calls, 1000, median(a.samples), median(b.samples));
    console.log(JSON.stringify({ suite, engine, name, profile: a.profile, throughput }));
  }
}
assert.ok(pairs);
