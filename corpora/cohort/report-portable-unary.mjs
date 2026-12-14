import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";

const [input, dir = "build/portable-unary", receipts = join(dir, "results")] = process.argv.slice(2);
const profiles = ["plain", "hand", "portable", "adaptive", "adaptive-end"];
const kernels = ["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias",
  "complexConjugate", "packedByteSwap"];
const inputSha256 = createHash("sha256").update(readFileSync(input)).digest("hex");
const hashes = new Map(readFileSync(join(dir, "wasm.sha256"), "utf8").trim().split("\n").map(line => {
  const [, hash, path] = /^([0-9a-f]{64}) {2}(.+)\.wasm$/.exec(line);
  return [basename(path), hash];
}));
assert.deepEqual([...hashes.keys()].sort(), profiles.toSorted());
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const geo = samples => Math.exp(samples.reduce((sum, sample) => sum + Math.log(sample), 0) / samples.length);
function read(stem) {
  const path = join(receipts, stem + ".jsonl");
  const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  return bytes.toString().trim().split("\n").map(line => JSON.parse(line));
}

for (const size of [65536, 262144, 524288, 1048576]) {
  const orders = ["forward", "reverse"];
  const rows = orders.map(order => {
    const result = read(`wago-${order}-${size}`);
    assert.equal(result.length, profiles.length * kernels.length);
    const data = new Map();
    for (const row of result) {
      assert.equal(row.arch, "arm64");
      assert.equal(row.order, order);
      assert.equal(row.inputSha256, inputSha256);
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.bufferPhase, 0);
      assert.equal(row.size, size);
      assert.equal(row.calls, 33554432 / size);
      assert.ok(kernels.includes(row.kernel) && profiles.includes(row.name));
      assert.equal(row.sha256, hashes.get(row.name));
      assert.equal(row.medianNS, median(row.samplesNS));
      const key = row.name + "/" + row.kernel;
      assert.ok(!data.has(key));
      data.set(key, row.medianNS);
    }
    return data;
  });
  for (const candidate of ["adaptive", "adaptive-end"]) {
    const results = kernels.map(name => {
      const perOrder = rows.map(data => data.get("portable/" + name) / data.get(candidate + "/" + name));
      const wago = Object.fromEntries(profiles.map(profile => [profile, 32e9 /
        geo(rows.map(data => data.get(profile + "/" + name)))]));
      return { name, wago, wagoGain: geo(perOrder), wagoOrders: perOrder };
    });
    for (const [runtime, engine] of [["node", "V8"], ["bun", "JavaScriptCore"]]) {
      const pairs = orders.map((order, i) => {
        const result = read(`${runtime}-${candidate}-${order}-${size}`);
        assert.equal(result.length, 24);
        const data = new Map();
        for (const row of result) {
          assert.equal(row.arch, "arm64");
          assert.equal(row.engine, engine);
          assert.equal(row.inputSha256, inputSha256);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, 16777216 / size);
          assert.deepEqual(row.bufferPhases, [0, 0]);
          const expected = [hashes.get("portable"), hashes.get(candidate)];
          assert.deepEqual(row.moduleSha256, i ? expected.toReversed() : expected);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          assert.ok(!data.has(row.name));
          data.set(row.name, [0, 1].map(index => median(row.samples.map(sample => sample[i ? 1 - index : index]))));
        }
        return data;
      });
      for (const row of results) {
        const [a, b] = pairs.map(data => data.get(row.name));
        row[runtime] = [0, 1].map(i => 16000 / geo([a[i], b[i]]));
        row[runtime + "Gain"] = row[runtime][1] / row[runtime][0];
        row[runtime + "Orders"] = [a[0] / a[1], b[0] / b[1]];
      }
    }
    const summary = Object.fromEntries(["node", "bun", "wago"].map(runtime => [runtime,
      geo(results.map(row => row[runtime + "Gain"]))]));
    console.log(JSON.stringify({ size, candidate, inputSha256, summary, kernels: results }));
  }
}
