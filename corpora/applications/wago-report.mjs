import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [payload, receipts = "corpora/results"] = process.argv.slice(2);
const profiles = ["plain", "hand", "portable", "x64", "wago"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hashes = new Map(
  profiles.map((p) => [
    p,
    hash(readFileSync("build/corpora/wago-applications/" + p + ".wasm")),
  ]),
);
const inputSha256 = hash(readFileSync(payload));
const read = (order) =>
  readFileSync(
    join(receipts, "hub-wago-applications-" + order + ".jsonl"),
    "utf8",
  )
    .trim()
    .split("\n")
    .map(JSON.parse);
const [forward, reverse] = ["forward", "reverse"].map(read);
assert.equal(forward.length, 24 * profiles.length);
assert.equal(reverse.length, forward.length);
const rates = new Map();
for (const a of forward) {
  const r = reverse.find(
    (row) => row.kernel === a.kernel && row.name === a.name,
  );
  for (const row of [a, r]) {
    assert.equal(row.sha256, hashes.get(a.name));
    assert.equal(row.inputSha256, inputSha256);
    assert.equal(row.wagoRevision, a.wagoRevision);
    assert.equal(row.arch, "amd64");
    assert.equal(row.size, 65536);
    assert.equal(row.calls, 512);
    assert.equal(row.samplesNS.length, 9);
    assert.equal(row.medianNS, [...row.samplesNS].sort((a, b) => a - b)[4]);
  }
  const bucket = rates.get(a.kernel) ?? {};
  assert.equal(bucket[a.name], undefined);
  bucket[a.name] =
    (a.calls * a.size * 1e9) / (1048576 * Math.sqrt(a.medianNS * r.medianNS));
  rates.set(a.kernel, bucket);
}
assert.equal(rates.size, 24);
for (const [name, rate] of rates) {
  assert.equal(Object.keys(rate).length, profiles.length);
  console.log(JSON.stringify({ name, MiBPerSecond: rate }));
}
const geomean = (values) =>
  Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
for (const profile of ["portable", "x64", "wago"]) {
  const relative = [...rates.values()].map((row) => ({
    plain: row[profile] / row.plain,
    hand: row[profile] / row.hand,
  }));
  console.log(
    JSON.stringify({
      profile,
      plain: geomean(relative.map((x) => x.plain)),
      hand: geomean(relative.map((x) => x.hand)),
      at130: relative.filter((x) => x.plain >= 1.3).length,
      at150: relative.filter((x) => x.plain >= 1.5).length,
    }),
  );
}
