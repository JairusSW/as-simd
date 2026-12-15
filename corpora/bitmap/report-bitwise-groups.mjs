import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, input, receipts, ...sizes] = process.argv.slice(2);
const suite = process.env.AS_SIMD_BITWISE_SUITE ?? "bitwise-groups";
const modules = process.env.AS_SIMD_BITWISE_MODULES ?? `build/${suite}`;
const bufferPhase = Number(process.env.AS_SIMD_BUFFER_PHASE ?? 0);
assert.ok(Number.isInteger(bufferPhase) && bufferPhase >= 0 && bufferPhase < 64);
const engines = new Set((process.env.AS_SIMD_BITWISE_ENGINES ?? "v8 jsc wago").trim().split(/\s+/));
assert.ok([...engines].every(engine => ["v8", "jsc", "wago"].includes(engine)));
const schedules = new Map([
  ["bitwise-groups", ["mixed2", "mixed4", "mixed8", "gp4", "gp8"]],
  ["native-bitwise", ["loads2", "loads4", "loads4r", "loads8", "loads8r"]],
  ["bitwise-end-tiles", ["endtiles4", "endtiles8"]],
  ["bitwise-preset", ["auto"]],
  ["packed-nibble-lookup", ["polyfill", "auto"]],
  ["native-nibble-lookup", ["auto", "arithmetic"]],
  ["bitwise-sparse", ["sparse4", "sparse8"]],
  ["bitwise-adaptive", ["adaptive"]],
  ["bitwise-resume", ["adaptive", "resume"]],
  ["neutral-audio", ["resume"]],
  ["neutral-copy", ["vector", "mixed"]],
  ["neutral-bitmap", ["auto"]],
  ["neutral-intersection", ["auto"]],
  ["fixed-point-maps", ["auto"]],
  ["stable-average", ["equal", "rounded"]],
  ["parity-update", ["adaptive", "resume", "auto"]],
  ["parity-alias", ["auto"]],
]);
assert.ok(schedules.has(suite));
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const moduleHash = (engine, variant) => hash(`${modules}/${arch}/${engine}/${variant}.wasm`);
const inputHash = hash(input);
const audio = suite === "neutral-audio";
const neutralCopy = suite === "neutral-copy";
const parity = suite === "parity-update";
const lookup = suite === "packed-nibble-lookup";
const nativeLookup = suite === "native-nibble-lookup";
const parityAlias = suite === "parity-alias";
const bitmap = suite === "neutral-bitmap";
const intersection = suite === "neutral-intersection";
const fixedPoint = suite === "fixed-point-maps";
const stableAverage = suite === "stable-average";
const singlePass = fixedPoint && process.env.AS_SIMD_FIXED_POINT_SINGLE_PASS === "1" ||
  stableAverage && process.env.AS_SIMD_STABLE_AVERAGE_SINGLE_PASS === "1";
const sparse = audio || suite === "bitwise-sparse" || suite === "bitwise-adaptive" || suite === "bitwise-resume";
const variants = parityAlias || bitmap || intersection || fixedPoint || stableAverage ? schedules.get(suite) :
  sparse || neutralCopy ? ["plain", ...schedules.get(suite)] : ["plain", "hand", ...schedules.get(suite)];
const kernels = lookup || nativeLookup ? ["hexDigits", "utf8Widths", "nibblePopcounts", "paletteIndices",
  ...(nativeLookup ? ["byteDistance"] : [])] :
  fixedPoint ? ["pcmMagnitude", "lumaBrightness", "thresholdImage"] :
  neutralCopy ? ["bitmapDifference", "pcmMix", "pcmResidual", "bitmapUnion"] :
  stableAverage ? ["lumaBlend", "blendStable16"] :
  intersection ? ["intersectBitmap"] :
  bitmap ? ["bitmapDifference", "setBitmapBits", "toggleBitmapBits"] :
  parity || parityAlias ? ["parityUpdate", "parityUpdateLeft"] : audio ? ["pcmMix", "pcmResidual"] : sparse ?
  ["raidParity", "clearMask", "setMask"] : ["bitmapDifference", "raidParity", "bitmapSelect"];
const orders = ["forward", "reverse"];
const median = samples => {
  assert.equal(samples.length, 9);
  return [...samples].sort((a, b) => a - b)[4];
};
const rate = (size, calls, times, units) => size * calls * units / (1048576 * Math.sqrt(times[0] * times[1]));

for (const size of sizes.map(Number)) {
  const rows = (engine, order) => {
    const path = join(receipts, `${arch}-${suite}-${engine}-${order}-${size}.jsonl`);
    const contents = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
    return contents.toString("utf8").trim().split("\n").map(JSON.parse);
  };
  for (const [engine, runtime, name] of [["v8", "node", "V8"], ["jsc", "bun", "JavaScriptCore"]]) {
    if (!engines.has(engine)) continue;
    const calls = singlePass ? 1 : (lookup || nativeLookup ? 4194304 : 16777216) / size;
    const comparisons = (lookup || nativeLookup ? ["auto"] : variants).map(variant => [variant, "control", variant]);
    if (parity || lookup || nativeLookup) comparisons.push(["plain-auto", "plain", "auto"], ["hand-auto", "hand", "auto"]);
    if (lookup) comparisons.push(["polyfill-auto", "polyfill", "auto"]);
    if (nativeLookup) comparisons.push(["auto-arithmetic", "auto", "arithmetic"]);
    if (neutralCopy) comparisons.push(["plain-vector", "plain", "vector"], ["plain-mixed", "plain", "mixed"]);
    for (const [label, base, variant] of comparisons) {
      const digests = [base, variant].map(value => moduleHash(engine, value));
      const data = orders.map(order => rows(`${runtime}-${label}`, order));
      for (const kernel of kernels) {
        const times = data.map((samples, i) => {
          assert.equal(samples.length, kernels.length);
          const row = samples.find(record => record.name === kernel);
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.outputAlias, process.env.AS_SIMD_OUTPUT_ALIAS);
          if (bitmap || intersection || fixedPoint || stableAverage || neutralCopy)
            assert.deepEqual(row.bufferPhases, [bufferPhase, bufferPhase]);
          assert.equal(row.engine, name);
          assert.equal(row.arch, arch);
          assert.deepEqual(row.moduleSha256, i ? [...digests].reverse() : digests);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          return [0, 1].map(j => median(row.samples.map(pair => pair[(i + j) % 2])));
        });
        const [baseline, candidate] = [0, 1].map(j => rate(size, calls, times.map(pair => pair[j]), 1000));
        console.log(JSON.stringify({
          arch, size, engine, kernel, variant, ...(base === "control" ? {} : { base }), baseline, rate: candidate,
        }));
      }
    }
  }
  if (!engines.has("wago")) continue;
  const profiles = [...variants, "control"];
  const calls = singlePass ? 1 : (lookup || nativeLookup ? 4194304 : 33554432) / size;
  const data = orders.map(order => rows("wago", order));
  for (const kernel of kernels) {
    const rates = profiles.map(variant => {
      const times = data.map((samples, i) => {
        assert.equal(samples.length, kernels.length * profiles.length);
        const row = samples.find(record => record.kernel === kernel && record.name === variant);
        assert.equal(row.size, size);
        assert.equal(row.calls, calls);
        assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(row.order, orders[i]);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.inputSha256, inputHash);
        assert.equal(row.outputAlias, process.env.AS_SIMD_OUTPUT_ALIAS);
        if (bitmap || intersection || fixedPoint || stableAverage || neutralCopy) assert.equal(row.bufferPhase, bufferPhase);
        assert.equal(row.sha256, moduleHash("wago", variant));
        assert.equal(row.medianNS, median(row.samplesNS));
        return row.medianNS;
      });
      return rate(size, calls, times, 1e9);
    });
    for (const [i, variant] of variants.entries())
      console.log(JSON.stringify({ arch, size, engine: "wago", kernel, variant, baseline: rates.at(-1), rate: rates[i] }));
  }
}
