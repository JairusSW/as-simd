import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [dir, payload, receipts] = process.argv.slice(2);
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const input = hash(payload);
const read = name => {
  const raw = readFileSync(join(receipts, name));
  return (name.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8").trim()
    .split("\n").map(JSON.parse);
};
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const names = ["containsNulOrFF", "containsNulOrFFFF"];
let pairs = 0;
for (const file of readdirSync(receipts)) {
  const match = /^(arm64|x64)-(node|bun)-forward\.jsonl(?:\.gz)?$/.exec(file);
  if (!match) continue;
  pairs++;
  const [, arch, engine] = match;
  const hashes = [0, 1].map(profile => hash(join(dir, `${arch}-${profile}.wasm`)));
  const [forward, reverse] = [file, file.replace("-forward.", "-reverse.")].map(read);
  for (const rows of [forward, reverse]) assert.deepEqual(rows.map(row => row.name), names);
  for (let i = 0; i < names.length; i++) {
    const a = forward[i], b = reverse[i];
    for (const [row, orderHashes] of [[a, hashes], [b, hashes.toReversed()]]) {
      assert.equal(row.inputSha256, input);
      assert.deepEqual(row.moduleSha256, orderHashes);
      assert.equal(row.length, 65536);
      assert.equal(row.callsPerRound, 512);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    const rates = [0, 1].map(p => Math.round(32000 /
      Math.sqrt(median(a.samples.map(pair => pair[p])) * median(b.samples.map(pair => pair[1 - p])))));
    console.log(JSON.stringify({ arch, engine, name: a.name, rates, speedup: Math.sqrt(a.median / b.median) }));
  }
}
assert.ok(pairs, "No Boolean scan timing pairs found.");
