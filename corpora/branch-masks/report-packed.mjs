import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, results, revision] = process.argv.slice(2);
assert.ok(arch && payload && results && revision);
const v8Tiers = revision === "v8-tiers";
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const input = hash(payload);
const moduleHash = (engine, profile) => hash(`build/corpora/packed-lane/${arch}-${engine}/${profile}.wasm`);
const read = name => readFileSync(join(results, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const orders = ["forward", "reverse"];
const kernels = ["stringEvents", "lineBreaks"];
const profiles = ["plain", "control", "mask", "hand", "packed"];
const jsRuntimes = v8Tiers ? [["v8", "default"], ["v8", "turbofan"]] : [["v8", "v8"], ["jsc", "jsc"]];
const jsProfiles = v8Tiers ? ["plain", "hand", "packed"] : profiles.slice(0, -1);
const optimized = v8Tiers ? "default" : "packed";
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
  return samples.toSorted((a, b) => a - b)[4];
}
const geometric = (first, second) => Math.sqrt(first * second);
for (const size of [1024, 65536, 1048576]) {
  for (const [engine, tier] of jsRuntimes) {
    for (const profile of jsProfiles) {
      const captures = orders.map(order => read(`${tier}-${size}-${profile}-${order}`));
      for (const rows of captures) assert.deepEqual(rows.map(row => row.name), kernels);
      for (const [i, kernel] of kernels.entries()) {
        const observations = captures.map((rows, order) => {
          const row = rows[i];
          assert.equal(row.arch, arch);
          assert.equal(row.length, size);
          assert.equal(row.inputSha256, input);
          const hashes = [profile, optimized].map(p => moduleHash(engine, p));
          assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
          if (v8Tiers) assert.equal(row.runtimeFlags.includes("--no-liftoff"), tier === "turbofan");
          assert.equal(row.callsPerRound, 16777216 / size);
          assert.equal(median(row.samples.map(([a, b]) => a / b)), row.median);
          return {
            rates: [order, 1 - order].map(j => size * row.callsPerRound * 1000 / (1048576 * median(row.samples.map(x => x[j])))),
            ratio: order ? 1 / row.median : row.median,
          };
        });
        const [baselineMiBps, optimizedMiBps] = [0, 1].map(j => geometric(...observations.map(row => row.rates[j])));
        const pairedRatios = observations.map(row => row.ratio);
        console.log(JSON.stringify({ size, engine, kernel, profile, baselineMiBps, optimizedMiBps,
          pairedRatio: geometric(...pairedRatios), pairedRatios, ...(v8Tiers ? { tier } : {}) }));
      }
    }
  }
  if (v8Tiers) continue;
  const captures = orders.map(order => read(`wago-${size}-${order}`));
  for (const rows of captures) assert.equal(rows.length, kernels.length * profiles.length);
  for (const kernel of kernels) {
    for (const profile of profiles) {
      const rates = captures.map((rows, i) => {
        const row = rows.find(item => item.kernel === kernel && item.name === profile);
        assert.equal(row.arch, arch);
        assert.equal(row.order, orders[i]);
        assert.equal(row.size, size);
        assert.equal(row.calls, 33554432 / size);
        assert.equal(row.inputSha256, input);
        assert.equal(row.sha256, moduleHash("wago", profile));
        assert.equal(row.wagoRevision, revision);
        assert.equal(median(row.samplesNS), row.medianNS);
        return size * row.calls * 1e9 / (1048576 * row.medianNS);
      });
      console.log(JSON.stringify({ size, engine: "wago", kernel, profile, mibps: geometric(...rates), rates }));
    }
  }
}
