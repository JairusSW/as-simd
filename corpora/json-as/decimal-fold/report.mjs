import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [modules, input, receipts = "corpora/results"] = process.argv.slice(2);
const payload = readFileSync(input);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const inputHash = hash(payload);
const digest = name => hash(readFileSync(join(modules, `canada-${name}.wasm`)));
const read = name => readFileSync(join(receipts, name), "utf8").trim().split("\n").map(JSON.parse);
const median = values => [...values].sort((a, b) => a - b)[4];
const rate = (calls, a, b, frequency) => payload.length * calls * frequency /
  (1048576 * Math.sqrt(a * b));

for (const name of readdirSync(receipts)) {
  const match = /^(hub|arm64)-json-number-(?:(hand|current|plain)-(0|1|2|gp|simd)-)?(wago|node|bun)-forward\.jsonl$/.exec(name);
  if (!match) continue;
  const [, host, base, profile, engine] = match;
  const forward = read(name), reverse = read(name.replace("-forward", "-reverse"));
  if (engine === "wago") {
    assert.equal(forward.length, 7);
    assert.equal(reverse.length, 7);
    for (const a of forward) {
      const r = reverse.find(row => row.profile === a.profile);
      for (const row of [a, r]) {
        assert.equal(row.model, "canada");
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.moduleSha256, digest(a.profile));
        assert.equal(row.arch, "amd64");
        assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.length, payload.length);
        assert.equal(row.calls, a.calls);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      console.log(JSON.stringify({ host, engine, phase: "parse", profile: a.profile,
        rate: rate(a.calls, a.medianNS, r.medianNS, 1e9) }));
    }
    continue;
  }
  const baseline = base === "hand" ? "current" : base;
  assert.equal(forward.length, 2);
  assert.equal(reverse.length, 2);
  const hashes = [digest(baseline), digest(profile)];
  for (const [i, a] of forward.entries()) {
    const r = reverse[i];
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(r.moduleSha256, [...hashes].reverse());
    for (const row of [a, r]) {
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.arch, host === "hub" ? "x64" : "arm64");
      assert.equal(row.phase, a.phase);
      assert.equal(row.calls, a.calls);
      assert.equal(row.samples.length, 9);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    const throughput = j => rate(a.calls, median(a.samples.map(s => s[j])),
      median(r.samples.map(s => s[1 - j])), 1000);
    console.log(JSON.stringify({ host, engine, phase: a.phase, baseline, profile,
      control: throughput(0), rate: throughput(1), speedup: Math.sqrt(a.median / r.median) }));
  }
}
