import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [
  modules = "build/json-short-prefix", receipts = join(modules, "results"), comparison = "guarded",
  model = "twitter", baseline,
] = process.argv.slice(2);
const parseOnly = comparison === "word-parse-only" || comparison === "word-escape-parse-only";
const roundtrip = comparison === "word-escape-roundtrip";
const wordEscape = comparison === "word-escape" || comparison === "word-escape-parse-only" || roundtrip;
const wordWriter = comparison === "word-writer" || wordEscape || parseOnly;
assert.ok(wordWriter || ["guarded", "three-modes", "packed-swar"].includes(comparison));
assert.ok(baseline === undefined || (wordEscape && ["escape-mask", "escape-tiered"].includes(baseline)));
const stages = wordWriter ? "build/json-packed-strings" : modules;
const input = readFileSync(join(stages, "upstream/assembly/__benches__/payloads", model + ".min.json"));
const hash = data => createHash("sha256").update(data).digest("hex");
const inputHash = hash(input);
const median = values => values.toSorted((a, b) => a - b)[4];
const read = file => {
  const data = readFileSync(join(receipts, file));
  return (file.endsWith(".gz") ? gunzipSync(data) : data).toString().trim().split("\n").map(JSON.parse);
};
const files = readdirSync(receipts);
const wago = files.find(file => /^wago-forward\.jsonl(?:\.gz)?$/.test(file));
if (wago) assert.equal(comparison, "word-writer");
let pairs = 0;
for (const file of files) {
  const match = /^(node|bun)-([0-4]|swar|swar-packed|clean|stream|hybrid|escape(?:-(?:mask|copy|resume|unicode|tiered|prefix))?|default)-forward\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  const [, runtime, profile] = match;
  const base = wordEscape ? baseline ?? "hybrid" : wordWriter || comparison === "guarded" ? "0" :
    comparison === "three-modes" ? "plain" : "swar";
  const hashes = [base, profile].map(name => hash(readFileSync(join(modules, `${model}-${name}.wasm`))));
  const forward = read(file);
  const reverse = read(file.replace("-forward.", "-reverse."));
  const phases = parseOnly ? ["parse"] : roundtrip ? ["roundtrip"] : ["parse", "serialize"];
  assert.equal(forward.length, phases.length);
  assert.equal(reverse.length, phases.length);
  for (const phase of phases) {
    const [a, b] = [forward, reverse].map(rows => rows.find(row => row.phase === phase));
    [a, b].forEach((row, order) => {
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.engine, runtime === "node" ? "V8" : "JavaScriptCore");
      if (wago) assert.equal(row.arch, "x64");
      assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
      assert.equal(row.calls, a.calls);
      assert.equal(row.samples.length, 9);
      assert.ok(row.samples.flat().every(value => Number.isFinite(value) && value > 0));
      assert.equal(row.median, median(row.samples.map(([first, second]) => first / second)));
    });
    const rates = [0, 1].map(index => input.length * a.calls * 1000 /
      (1048576 * Math.sqrt(median(a.samples.map(sample => sample[index])) *
        median(b.samples.map(sample => sample[1 - index])))));
    console.log(JSON.stringify({ runtime, phase, base, profile, baseline: rates[0], rate: rates[1] }));
  }
  pairs++;
}
if (wago) {
  const profiles = ["0", "hybrid"];
  const orders = ["forward", "reverse"];
  const rows = orders.map(order => read(wago.replace("forward", order)));
  assert.deepEqual(rows.map(side => side.map(row => row.profile)), [profiles, profiles.toReversed()]);
  const rates = profiles.map(profile => {
    const digest = hash(readFileSync(join(modules, `${model}-${profile}.wasm`)));
    const paired = rows.map(side => side.find(row => row.profile === profile));
    const calls = paired[0].calls;
    assert.ok(Number.isSafeInteger(calls) && calls > 0);
    for (const [i, row] of paired.entries()) {
      assert.equal(row.engine, "Wago");
      assert.equal(row.arch, "amd64");
      assert.equal(row.model, model);
      assert.equal(row.phase, "serialize");
      assert.equal(row.order, orders[i]);
      assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.moduleSha256, digest);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.length, input.length);
      assert.equal(row.calls, calls);
      assert.equal(row.samplesNS.length, 9);
      assert.ok(row.samplesNS.every(value => Number.isFinite(value) && value > 0));
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    return input.length * calls * 1e9 / (1048576 * Math.sqrt(paired[0].medianNS * paired[1].medianNS));
  });
  console.log(JSON.stringify({
    runtime: "wago", phase: "serialize", base: profiles[0], profile: profiles[1], baseline: rates[0], rate: rates[1],
  }));
  pairs++;
}
assert.ok(pairs > 0);
