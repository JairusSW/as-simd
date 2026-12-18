import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root] = process.argv.slice(2);
const read = file => readFileSync(join(root, file));
const hash = profile => createHash("sha256").update(read(profile + ".wasm")).digest("hex");
const digests = [hash("control"), hash("default")];
const rows = order => read(order + ".jsonl").toString().trim().split("\n").map(JSON.parse);
const key = ({ name, length, hit }) => `${name}/${length}/${hit}`;
const expected = ["channelRun", "codeUnitRun", "taggedRun"].flatMap(name =>
  [32, 256, 4096].flatMap(length => [0, length / 2, -1].map(hit => key({ name, length, hit }))));
const forward = rows("forward");
const reverse = rows("reverse");
for (const samples of [forward, reverse]) {
  assert.deepEqual(samples.map(key), expected);
  for (const row of samples) {
    assert.equal(row.arch, "arm64");
    assert.deepEqual(row.moduleSha256, samples === forward ? digests : [...digests].reverse());
    assert.equal(row.samples.length, 12);
    const ratios = row.samples.map(([a, b]) => {
      assert.ok(Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0);
      return a / b;
    }).sort((a, b) => a - b);
    assert.equal(row.median, (ratios[5] + ratios[6]) / 2);
  }
}
for (const [index, first] of forward.entries()) {
  const second = reverse[index];
  assert.equal(first.rounds, second.rounds);
  const { name, length, hit } = first;
  console.log(JSON.stringify({ name, length, hit, speedup: Math.sqrt(first.median / second.median) }));
}
