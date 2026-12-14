import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const [input, results, suite = "widths", modules] = process.argv.slice(2);
assert.ok(["widths", "adaptive", "hand", "jsc", "binary-cursor"].includes(suite));
const root = modules ?? (suite === "jsc" ? "build/jsc-streams" :
  suite === "binary-cursor" ? "build/v8-streams-binary-cursor" : "build/v8-streams");
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputSha256 = digest(input);
const profiles = {
  adaptive: ["plain", "control", "adaptive"],
  hand: ["hand", "adaptive"],
  "binary-cursor": ["plain", "hand", "default", "cursor"],
  jsc: ["hand", "default", "compact", "pairs2", "groups8", "inline-constants", "group-count", "end-cursor"],
  widths: ["plain", "hand", "control", "compact", "pairs2", "no-short-pairs"],
}[suite];
const hashes = Object.fromEntries(profiles.map(profile => [profile, digest(`${root}/${profile}.wasm`)]));
const names = new Set(WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(`${root}/${profiles[0]}.wasm`)))
  .filter(({ kind, name }) => kind === "function" && !name.startsWith("__")).map(({ name }) => name));
assert.equal(names.size, 24);
const unary = new Set(["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias", "complexConjugate", "packedByteSwap"]);
const binary = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(sample => Number.isFinite(sample) && sample > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const geo = values => Math.exp(values.reduce((total, x) => total + Math.log(x), 0) / values.length);
for (const tier of suite === "hand" || suite === "jsc" ? ["default"] : ["default", "turbofan"]) {
  const pairs = {
    adaptive: [["plain", "adaptive"], ["control", "adaptive"]],
    hand: [["hand", "adaptive"]],
    "binary-cursor": [["default", "cursor"], ["plain", "cursor"], ["hand", "cursor"]],
    jsc: [["hand", "default"], ["default", "compact"], ["default", "pairs2"],
      ["default", "groups8"], ["default", "inline-constants"], ["default", "group-count"], ["default", "end-cursor"]],
    widths: [["plain", "control"], ["control", "compact"], ["control", "no-short-pairs"]],
  }[suite];
  if (suite === "widths" && tier === "default") pairs.push(["hand", "control"], ["control", "pairs2"]);
  const sizes = suite === "adaptive" ? [65536, 131072, 262144, 524288, 1048576] :
    suite === "binary-cursor" ? [65536, 262144, 1048576] : [65536, 1048576];
  for (const size of sizes) {
    for (const [before, after] of pairs) {
      const samples = ["forward", "reverse"].map((order, i) => {
        const path = `${results}/${tier}-${size}-${order}-${before}-${after}.jsonl`;
        const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
        const entries = bytes.toString().trim().split("\n").map(JSON.parse);
        assert.equal(entries.length, names.size);
        const moduleSha256 = [hashes[before], hashes[after]];
        if (i) moduleSha256.reverse();
        const byProgram = new Map();
        for (const row of entries) {
          assert.equal(row.arch, "arm64");
          assert.equal(row.engine, suite === "jsc" ? "JavaScriptCore" : "V8");
          assert.equal(row.runtimeFlags.includes("--no-liftoff"), tier === "turbofan");
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.moduleSha256, moduleSha256);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound * size, 33554432);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          assert.ok(names.has(row.name) && !byProgram.has(row.name));
          byProgram.set(row.name, [0, 1].map(j => median(row.samples.map(pair => pair[i ? 1 - j : j]))));
        }
        return byProgram;
      });
      const [forward, reverse] = samples;
      assert.deepEqual(new Set(forward.keys()), new Set(reverse.keys()));
      const kernels = [...forward.keys()].map(name => {
        const [baseline, candidate] = [0, 1].map(i => 32000 / Math.sqrt(forward.get(name)[i] * reverse.get(name)[i]));
        return { name, baseline, candidate, ratio: candidate / baseline };
      });
      const singleInput = kernels.filter(row => unary.has(row.name));
      assert.equal(singleInput.length, unary.size);
      let twoInput;
      if (suite === "binary-cursor") {
        const pairedInputs = kernels.filter(row => binary.has(row.name));
        assert.equal(pairedInputs.length, binary.size);
        twoInput = geo(pairedInputs.map(row => row.ratio));
      }
      console.log(JSON.stringify({ tier, size, before, after,
        overall: geo(kernels.map(row => row.ratio)), singleInput: geo(singleInput.map(row => row.ratio)),
        twoInput, kernels }));
    }
  }
}
