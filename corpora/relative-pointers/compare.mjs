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
const balanced = (a, b, c, d) =>
  Math.exp((Math.log(a) - Math.log(b) - Math.log(c) + Math.log(d)) / 4);
if (process.argv[5] === "--verify") {
  const observed = readFileSync(payload, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const names = new Set(
    WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(baseline)))
      .filter((entry) => entry.kind === "function")
      .map((entry) => entry.name),
  );
  assert.equal(names.size, 6);
  for (const row of observed) {
    assert.ok(names.delete(row.name));
    assert.deepEqual(row.moduleSha256, pair);
    assert.equal(row.trials.length, 4);
    for (const [i, trial] of row.trials.entries()) {
      assert.equal(trial.name, row.name);
      assert.equal(trial.inputSha256, row.trials[0].inputSha256);
      assert.deepEqual(
        trial.moduleSha256,
        i === 1 || i === 2 ? [...pair].reverse() : pair,
      );
      const ratios = trial.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      assert.equal(ratios.length, 9);
      assert.ok(ratios.every((r) => Number.isFinite(r) && r > 0));
      assert.equal(ratios[4], trial.median);
    }
    const expected = balanced(...row.trials.map((t) => t.median));
    // exp and log can differ by a last-place bit between the engines.
    assert.ok(
      Math.abs(expected - row.throughputRatio) <= 4 * Number.EPSILON * expected,
    );
  }
  assert.equal(names.size, 0);
  console.log(payload + " matched both module orders and all four trials");
  process.exit(0);
}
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
      throughputRatio: balanced(a, b, c, d),
      trials: rows,
    }),
  );
}
