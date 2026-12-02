import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(
  new URL("../applications/run.mjs", import.meta.url),
);
const [baseline, candidate, payload] = process.argv.slice(2);
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const pair = [hash(baseline), hash(candidate)];
const trials = [];
// Use two fresh processes per order and reverse the order of each pair.
for (const reverse of [false, true, true, false]) {
  const files = reverse ? [candidate, baseline] : [baseline, candidate];
  const result = execFileSync(
    process.execPath,
    [runner, ...files, payload, "65536", "67108864"],
    { encoding: "utf8" },
  );
  trials.push(
    result
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
  );
}
for (let i = 0; i < trials[0].length; ++i) {
  const rows = trials.map((trial) => trial[i]);
  assert.ok(
    rows.every(
      (row) =>
        row.name === rows[0].name && row.inputSha256 === rows[0].inputSha256,
    ),
  );
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(
      row.moduleSha256,
      i === 1 || i === 2 ? [...pair].reverse() : pair,
    );
  }
  const [a, b, c, d] = rows.map((r) => r.median);
  console.log(
    JSON.stringify({
      name: rows[0].name,
      moduleSha256: pair,
      throughputRatio: Math.exp(
        (Math.log(a) - Math.log(b) - Math.log(c) + Math.log(d)) / 4,
      ),
      trials: rows,
    }),
  );
}
