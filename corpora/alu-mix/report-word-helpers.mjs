import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [modules, payload, receipts = "corpora/results"] = process.argv.slice(2);
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputHash = hash(payload);
const read = (file) =>
  readFileSync(join(receipts, file), "utf8").trim().split("\n").map(JSON.parse);
const median = (values) => [...values].sort((a, b) => a - b)[4];
const rate = (size, calls, first, second, units) =>
  (size * calls * units) / (1048576 * Math.sqrt(first * second));

for (const file of readdirSync(receipts).sort()) {
  const match = /^(hub|arm64)-(word-helpers(?:-packed)?)(?:-(swar-0|plain|hand))?-(node|bun|wago)-forward\.jsonl$/.exec(file);
  if (!match) continue;
  const [, host, suite, baseline, engine] = match;
  const digest = (name) => hash(join(modules, suite, name + ".wasm"));
  const forward = read(file);
  const reverse = read(file.replace("-forward", "-reverse"));
  const kernels = suite === "word-helpers" ? 4 : 3;
  assert.equal(forward.length, kernels * (engine === "wago" ? 4 : 1));
  assert.equal(reverse.length, forward.length);

  if (engine === "wago") {
    for (const a of forward) {
      const b = reverse.find(r => r.kernel === a.kernel && r.name === a.name);
      for (const row of [a, b]) {
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.sha256, digest(a.name));
        assert.equal(row.calls, a.calls);
        assert.equal(row.size, 65536);
        assert.equal(row.arch, "amd64");
        assert.equal(row.wagoRevision, a.wagoRevision);
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      console.log(JSON.stringify({
        host, suite, engine, name: a.kernel, profile: a.name,
        rate: rate(a.size, a.calls, a.medianNS, b.medianNS, 1e9),
      }));
    }
    continue;
  }

  const hashes = [digest(baseline), digest("swar-1")];
  for (const [i, a] of forward.entries()) {
    const b = reverse[i];
    for (const row of [a, b]) {
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.name, a.name);
      assert.equal(row.callsPerRound, a.callsPerRound);
      assert.equal(row.length, 65536);
      assert.equal(row.arch, host === "hub" ? "x64" : "arm64");
      assert.equal(row.samples.length, 9);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(b.moduleSha256, [...hashes].reverse());
    const throughput = (index) => rate(a.length, a.callsPerRound,
      median(a.samples.map(s => s[index])), median(b.samples.map(s => s[1 - index])), 1000);
    console.log(JSON.stringify({
      host, suite, engine, baseline, name: a.name, control: throughput(0),
      rate: throughput(1), speedup: Math.sqrt(a.median / b.median),
    }));
  }
}
