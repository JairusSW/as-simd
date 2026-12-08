import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [input, modules = "build/bitmap-grouped", receipts = "corpora/results"] =
  process.argv.slice(2);
const digest = path =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const inputSha256 = digest(input);
const moduleHash = (hint, profile) =>
  digest(join(modules, hint, profile + ".wasm"));
const rows = (name, order, size) =>
  readFileSync(join(receipts, `hub-bitmap-grouped-${name}-${order}-${size}.jsonl`), "utf8")
    .trim().split("\n").map(JSON.parse);
const median = samples => {
  assert.equal(samples.length, 9);
  return [...samples].sort((a, b) => a - b)[4];
};
const geometric = (a, b) => Math.sqrt(a * b);

for (const size of [65536, 1048576]) {
  const calls = 33554432 / size;
  for (const [executable, engine] of [["node", "V8"], ["bun", "JavaScriptCore"]]) {
    for (const baseline of ["plain", "control"]) {
      const variants = [moduleHash(baseline === "plain" ? "wago" : executable, baseline),
        moduleHash(executable, "auto")];
      const pairs = ["forward", "reverse"].map((order, i) => {
        const data = rows(executable + "-" + baseline, order, size);
        assert.equal(data.length, 24);
        return new Map(data.map(row => {
          assert.equal(row.arch, "x64");
          assert.equal(row.engine, engine);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.moduleSha256, i ? [...variants].reverse() : variants);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          return [row.name, [0, 1].map(j => median(row.samples.map(pair => pair[(j + i) % 2])))];
        }));
      });
      assert.equal(pairs[0].size, 24);
      assert.equal(pairs[1].size, 24);
      for (const [kernel, a] of pairs[0]) {
        const b = pairs[1].get(kernel);
        const [control, rate] = [0, 1].map(i => 32000 / geometric(a[i], b[i]));
        console.log(JSON.stringify({ size, engine, baseline, kernel, control, rate }));
      }
    }
  }

  const wago = ["forward", "reverse"].map(order => {
    const data = rows("wago", order, size);
    assert.equal(data.length, 96);
    return new Map(data.map(row => {
      assert.equal(row.arch, "amd64");
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.order, order);
      assert.equal(row.size, size);
      assert.equal(row.calls, calls);
      assert.equal(row.sha256, moduleHash("wago", row.name));
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.medianNS, median(row.samplesNS));
      return [row.name + "/" + row.kernel, row.medianNS];
    }));
  });
  assert.equal(wago[0].size, 96);
  assert.equal(wago[1].size, 96);
  for (const key of wago[0].keys()) {
    if (!key.startsWith("auto/")) continue;
    const kernel = key.slice(5);
    const rate = name => 32e9 / geometric(wago[0].get(name), wago[1].get(name));
    for (const baseline of ["plain", "control", "hand"]) {
      console.log(JSON.stringify({
        size, engine: "Wago", baseline, kernel, control: rate(baseline + "/" + kernel), rate: rate(key),
      }));
    }
  }
}
