import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, directory, prefix = "", wago] = process.argv.slice(2);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const input = hash(readFileSync(payload));
const wasmHash = (engine, name) => hash(readFileSync(`build/xxh-stripe/${arch}-${engine}/bench-${name}.wasm`));
const variants = ["plain", "hand", "preload", "unroll2", "unroll4", "premultiply", "gp-vector-load"];
const orders = ["forward", "reverse"];
const records = name => readFileSync(join(directory, prefix + name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
  return samples.slice().sort((a, b) => a - b)[4];
}
function combine(a, b) {
  return Math.sqrt(a * b).toFixed(2);
}
for (const size of [256, 65536, 1048576]) {
  const engines = size <= 65536 ? [["node", "v8"], ["bun", "jsc"]] : [];
  for (const [runtime, profile] of engines) {
    for (const variant of variants) {
      const observations = orders.map((order, i) => {
        const [row] = records(`${runtime}-${variant}-${size}-${order}`);
        assert.equal(row.name, "xxh64");
        assert.equal(row.length, size);
        assert.equal(row.inputSha256, input);
        const profiles = i ? [variant, "control"] : ["control", variant];
        assert.deepEqual(row.moduleSha256, profiles.map(name => wasmHash(profile, name)));
        assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
        const scale = 1000 * size * row.callsPerRound / 1048576;
        const rates = profiles.map((_, j) => scale / median(row.samples.map(sample => sample[j])));
        return i ? rates.reverse() : rates;
      });
      console.log(runtime, size, variant, combine(observations[0][0], observations[1][0]),
        combine(observations[0][1], observations[1][1]));
    }
  }
  if (wago !== "wago") continue;
  const captures = orders.map(order => records(`wago-${size}-${order}`));
  for (const variant of ["control", ...variants, "auto", "auto4"]) {
    const values = captures.map((rows, i) => {
      const row = rows.find(r => r.name === "bench-" + variant);
      assert.equal(row.kernel, "xxh64");
      assert.equal(row.order, orders[i]);
      assert.equal(row.size, size);
      assert.equal(row.inputSha256, input);
      assert.equal(row.sha256, wasmHash("wago", variant));
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.medianNS, median(row.samplesNS));
      return 1e9 * row.calls * size / 1048576 / row.medianNS;
    });
    console.log("wago", size, variant, combine(...values));
  }
}
