import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [input, modules = "build/bitmap-schedule", receipts = "corpora/results"] =
  process.argv.slice(2);
const digest = path =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = digest(input);
const moduleHash = (hint, profile) =>
  digest(join(modules, hint, profile + ".wasm"));
const rows = (name, order, size) =>
  readFileSync(join(receipts, `hub-bitmap-schedule-${name}-${order}-${size}.jsonl`), "utf8")
    .trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  return [...samples].sort((a, b) => a - b)[4];
};
const geometric = (a, b) => Math.sqrt(a * b);
const profiles = ["plain", "cursor", "group", "mixed", "words", "wide", "relative"];

for (const size of [65536, 1048576]) {
  const calls = 33554432 / size;
  for (const [hint, executable, engine] of [
    ["v8", "node", "V8"], ["jsc", "bun", "JavaScriptCore"],
  ]) {
    for (const profile of profiles) {
      const stem = executable + "-" + profile;
      const variants = [moduleHash(hint, "control"), moduleHash(hint, profile)];
      const samples = ["forward", "reverse"].map((order, i) => {
        const data = rows(stem, order, size);
        assert.equal(data.length, 1);
        const [row] = data;
        assert.equal(row.name, "raidParity");
        assert.equal(row.arch, "x64");
        assert.equal(row.engine, engine);
        assert.equal(row.length, size);
        assert.equal(row.callsPerRound, calls);
        assert.equal(row.inputSha256, inputSha256);
        assert.deepEqual(row.moduleSha256, i ? [...variants].reverse() : variants);
        assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
        return [0, 1].map(j => median(row.samples.map(pair => pair[(j + i) % 2])));
      });
      const [control, rate] = [0, 1].map(i =>
        32000 / geometric(samples[0][i], samples[1][i]));
      console.log(JSON.stringify({ size, engine, profile, control, rate }));
    }
  }

  const wago = ["forward", "reverse"].map(order => {
    const data = rows("wago", order, size);
    assert.equal(data.length, profiles.length + 1);
    return new Map(data.map(row => {
      assert.equal(row.arch, "amd64");
      assert.equal(row.kernel, "raidParity");
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.order, order);
      assert.equal(row.size, size);
      assert.equal(row.calls, calls);
      assert.equal(row.sha256, moduleHash("wago", row.name));
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.medianNS, median(row.samplesNS));
      return [row.name, row.medianNS];
    }));
  });
  const rate = name => 32e9 / geometric(wago[0].get(name), wago[1].get(name));
  const control = rate("control");
  for (const profile of profiles) {
    console.log(JSON.stringify({ size, engine: "Wago", profile, control, rate: rate(profile) }));
  }
}
