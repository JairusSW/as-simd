import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [build, receipts, input, revision] = process.argv.slice(2);
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const names = process.env.AS_SIMD_COMPARE_PROFILES?.split(" ") ?? ["plain", "control", "hand", "simd", "mixed"];
const hitMask = process.env.AS_SIMD_COMPARE_HIT === "high-bit" ? 128 : 1;
assert.deepEqual(names.slice(0, 3), ["plain", "control", "hand"]);
const hashes = names.map(name => digest(join(build, name + ".wasm")));
const payloadHash = digest(input);
const records = path => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
const median = values => values.toSorted((a, b) => a - b)[4];
const gmean = (a, b) => Math.sqrt(a * b);

for (const [label, engine] of [["v8", "V8"], ["jsc", "JavaScriptCore"], ["wago", "Wago"]]) {
  const forward = records(join(receipts, label + "-forward.jsonl"));
  const reverse = records(join(receipts, label + "-reverse.jsonl"));
  assert.equal(forward.length, 27);
  assert.equal(reverse.length, 27);
  const seen = new Set();
  for (const [i, a] of forward.entries()) {
    const b = reverse[i];
    const { bytes, hit, kernel, calls, scanned } = a;
    assert.ok(["commonPrefix", "commonUtf16", "unchangedRecords"].includes(kernel));
    assert.ok([64, 65536, 1048576].includes(bytes));
    assert.ok([0, bytes / 2, -1].includes(hit));
    seen.add(JSON.stringify([kernel, bytes, hit]));
    assert.equal(scanned, hit < 0 ? bytes : hit + 16);
    assert.equal(calls, Math.min(32768, Math.ceil(8388608 / scanned)));
    assert.deepEqual([b.bytes, b.hit, b.kernel, b.calls, b.scanned], [bytes, hit, kernel, calls, scanned]);
    for (const [row, order] of [[a, "forward"], [b, "reverse"]]) {
      assert.equal(row.order, order);
      assert.equal(row.engine, engine);
      assert.equal(row.hitMask ?? 1, hitMask);
      if (engine === "Wago") assert.equal(row.revision, revision);
      assert.equal(row.inputSha256, payloadHash);
      assert.deepEqual(row.profiles.map(profile => profile.name), names);
      assert.deepEqual(row.profiles.map(profile => profile.sha256), hashes);
      for (const profile of row.profiles) {
        assert.equal(profile.samplesNS.length, 9);
        assert.ok(profile.samplesNS.every(ns => Number.isFinite(ns) && ns > 0));
      }
    }
    const throughput = (row, p) => scanned * calls * 1e9 / (1048576 * median(row.profiles[p].samplesNS));
    const ratio = (row, before, after) => median(row.profiles[before].samplesNS.map((ns, r) =>
      ns / row.profiles[after].samplesNS[r]));
    const rows = names.map((name, j) => ({ name,
      mibps: gmean(throughput(a, j), throughput(b, j)),
      vsPlain: gmean(ratio(a, 0, j), ratio(b, 0, j)),
      vsHand: gmean(ratio(a, 2, j), ratio(b, 2, j)),
      vsControl: gmean(ratio(a, 1, j), ratio(b, 1, j)),
    }));
    console.log(JSON.stringify({ engine, kernel, bytes, hit, rows }));
  }
  assert.equal(seen.size, 27);
}
