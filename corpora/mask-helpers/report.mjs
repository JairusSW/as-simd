import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, twitter, results] = process.argv.slice(2);
const root = "build/mask-helpers";
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const sweep = process.env.MASK_HELPERS_SWEEP ?? "helpers";
const modes = {
  helpers: ["auto", "plain", "control", "hand"],
  ranges: ["range", "plain", "auto", "hand"],
  "simd-ranges": ["simd-range", "plain", "simd-control", "hand"],
  "pcm-mix": ["pcm-mix1", "pcm-simd", "pcm-mix2", "pcm-gp"],
  scratch: ["scratch", "scratch-control", "hand", "plain"],
  "unsigned-simd": ["simd-range", "plain", "simd-control", "hand"],
  "unsigned-words": ["word-range", "plain", "word-control"],
};
assert.ok(Object.hasOwn(modes, sweep));
const [candidate, ...controls] = modes[sweep];
const profiles = sweep === "helpers" ? ["plain", "control", "auto", "hand"] : [candidate, ...controls];
const unsigned = sweep.startsWith("unsigned-");
const rangeModules = process.env.AS_SIMD_RANGE_MODULES ?? "build/unsigned-ranges";
const hashes = Object.fromEntries(["wago", "v8", "jsc"].map(engine => {
  const directory = unsigned ? join(rangeModules, arch, engine) : join(root, arch);
  return [engine, Object.fromEntries(profiles.map(p => [p, digest(join(directory, p + ".wasm"))]))];
}));
const orders = ["forward", "reverse"];
const size = 65536;
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(s => Number.isFinite(s) && s > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
function read(stem) {
  const file = join(results, stem + ".jsonl");
  const bytes = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
  return bytes.toString().trim().split("\n").map(JSON.parse);
}
const rate = (calls, unit, a, b) => calls * size * unit / (1048576 * Math.sqrt(a * b));
const pcm = ["pcm16", ["quietBlocks"]];
const cases = unsigned ? [["windows", ["lumaWindowBlocks", "sampleWindowBlocks", "wordWindowBlocks"]]] :
  sweep === "helpers" ? [["twitter", ["structuralMasks", "nonAsciiBlocks"]], pcm] : [pcm];
for (const [payload, kernels] of cases) {
  const input = digest(payload === "pcm16" ? root + "/pcm16.bin" : twitter);
  const wago = orders.map(order => read("wago-" + payload + "-" + order));
  for (const kernel of kernels) {
    const wagoRates = Object.fromEntries(profiles.map(profile => {
      const samples = wago.map((rows, index) => {
        const list = rows.filter(r => r.kernel === kernel && r.name === profile);
        assert.equal(list.length, 1);
        const [r] = list;
        assert.equal(r.order, orders[index]);
        assert.equal(r.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(r.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(r.sha256, hashes.wago[profile]);
        assert.equal(r.inputSha256, input);
        assert.equal(r.size, size);
        assert.equal(r.calls, 512);
        assert.equal(r.medianNS, median(r.samplesNS));
        return r.medianNS;
      });
      return [profile, rate(512, 1e9, ...samples)];
    }));
    console.log(JSON.stringify({ arch, engine: "wago", payload, kernel, rates: wagoRates }));
    for (const engine of ["v8", "jsc"]) {
      for (const profile of profiles.filter(profile => profile !== candidate)) {
        const samples = orders.map((order, index) => {
          const list = read([engine, payload, profile, order].join("-")).filter(r => r.name === kernel);
          assert.equal(list.length, 1);
          const [r] = list;
          const modules = [hashes[engine][profile], hashes[engine][candidate]];
          assert.equal(r.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(r.arch, arch);
          assert.deepEqual(r.moduleSha256, index ? modules.toReversed() : modules);
          assert.equal(r.inputSha256, input);
          assert.equal(r.length, size);
          assert.equal(r.callsPerRound, 64);
          return [0, 1].map(i => median(r.samples.map(sample => sample[index ? 1 - i : i])));
        });
        const rates = Object.fromEntries([profile, candidate].map((p, i) =>
          [p, rate(64, 1000, samples[0][i], samples[1][i])]));
        console.log(JSON.stringify({ arch, engine, payload, kernel, rates }));
      }
    }
  }
}
