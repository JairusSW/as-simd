import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [arch, payload, directory, prefix = "", wago] = process.argv.slice(2);
const suite = process.env.AS_SIMD_XXH_STRIPE_SUITE;
const pipeline = suite === "pipeline", tags = suite === "signal-tags", fallback = suite === "fallback";
const rotate = suite === "fallback-rotate";
const phase = Number(process.env.AS_SIMD_BUFFER_PHASE ?? 0);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const input = hash(readFileSync(payload));
const modules = rotate ? "build/xxh-stripe-fallback-rotate" : tags ? "build/xxh-signal-tags" : fallback ? "build/xxh-stripe-fallback" :
  pipeline ? "build/xxh-stripe-pipeline" : "build/xxh-stripe";
const wasmHash = (engine, name) => hash(readFileSync(`${modules}/${arch}-${engine}/bench-${name}.wasm`));
const variants = rotate ? ["auto", "hand-auto", "plain-auto"] : tags ? ["plain", "hand", "auto", "hand-auto", "plain-auto"] :
  fallback ? ["plain", "polyfill", "hand", "auto", "private", "hand-auto", "plain-auto", "auto-private"] :
  pipeline ? ["plain", "hand", "auto2", "auto4", "early2", "early4", "mixed2", "mixed4"] :
    ["plain", "hand", "preload", "unroll2", "unroll4", "premultiply", "gp-vector-load"];
const wagoProfiles = rotate ? ["control", "plain", "hand", "auto"] : tags ? ["control", "plain", "hand", "auto"] :
  fallback ? ["control", "plain", "polyfill", "hand", "auto", "private"] : pipeline ? ["control", ...variants] :
  ["control", ...variants, "auto", "auto4"];
const orders = ["forward", "reverse"];
const kernels = tags ? ["stereoSampleTag", "multichannelSampleTag"] : ["xxh64"];
const records = name => readFileSync(join(directory, prefix + name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(x => Number.isFinite(x) && x > 0));
  return samples.slice().sort((a, b) => a - b)[4];
}
function combine(a, b) {
  return Math.sqrt(a * b).toFixed(2);
}
for (const size of rotate ? [1024, 65536, 1048576] : tags ? [240, 1008, 65520, 1048560] : pipeline || fallback ? [256, 1024, 65536, 1048576] : [256, 65536, 1048576]) {
  const engines = rotate || tags || pipeline || fallback || size <= 65536 ? [["node", "v8"], ["bun", "jsc"]] : [];
  for (const [runtime, profile] of engines) {
    for (const variant of variants) {
      const captures = orders.map(order => records(`${runtime}-${variant}-${size}-${order}`));
      for (const kernel of kernels) {
        const observations = captures.map((rows, i) => {
          assert.equal(rows.length, kernels.length);
          const row = rows.find(item => item.name === kernel);
          assert.equal(row.length, size);
          assert.equal(row.inputSha256, input);
          if (rotate || tags || pipeline || fallback) {
            assert.equal(row.arch, arch);
            assert.equal(row.callsPerRound, Math.floor((fallback || rotate ? 4194304 : 16777216) / size));
          }
          if (rotate) assert.deepEqual(row.bufferPhases, [phase, phase]);
          const names = variant === "hand-auto" ? ["hand", "auto"] : variant === "plain-auto" ?
            ["plain", "auto"] : variant === "auto-private" ? ["auto", "private"] : ["control", variant];
          if (i) names.reverse();
          assert.deepEqual(row.moduleSha256, names.map(name => wasmHash(profile, name)));
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          const scale = 1000 * size * row.callsPerRound / 1048576;
          const rates = names.map((_, j) => scale / median(row.samples.map(sample => sample[j])));
          return i ? rates.reverse() : rates;
        });
        console.log(runtime, size, ...(tags ? [kernel] : []), variant, combine(observations[0][0], observations[1][0]),
          combine(observations[0][1], observations[1][1]));
      }
    }
  }
  if (wago !== "wago") continue;
  const captures = orders.map(order => records(`wago-${size}-${order}`));
  for (const kernel of kernels) for (const variant of wagoProfiles) {
    const values = captures.map((rows, i) => {
      const row = rows.find(r => r.name === "bench-" + variant && r.kernel === kernel);
      assert.equal(row.order, orders[i]);
      assert.equal(row.size, size);
      assert.equal(row.inputSha256, input);
      assert.equal(row.sha256, wasmHash("wago", variant));
      assert.equal(row.wagoRevision,
        process.env.WAGO_STREAM_REVISION ?? "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.medianNS, median(row.samplesNS));
      if (fallback || rotate) assert.equal(row.calls, 4194304 / size);
      if (rotate) assert.equal(row.bufferPhase, phase);
      return 1e9 * row.calls * size / 1048576 / row.medianNS;
    });
    console.log("wago", size, ...(tags ? [kernel] : []), variant, combine(...values));
  }
}
