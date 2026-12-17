import { createHash } from "node:crypto";
import { hostSnapshot } from "../host-snapshot.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [baseline, candidate, input] = process.argv.slice(2);
const corpus = readFileSync(input);
const length = Number(process.argv[5] ?? 65536);
assert.ok(
  Number.isSafeInteger(length) &&
    length >= 16 &&
    length % 16 === 0 &&
    length <= 0x10000000,
  "choose a vector-aligned byte length up to 256 MiB",
);
const roundBytes = Number(process.argv[6] ?? 33554432);
assert.ok(Number.isSafeInteger(roundBytes) && roundBytes > 0);
const outputSpans = Number(process.argv[7] ?? 1);
assert.ok([1, 2, 3, 4].includes(outputSpans));
const fourInputs = process.env.AS_SIMD_INPUT_SPANS === "4";
const haloText = process.env.AS_SIMD_INPUT_HALO;
const inputHalo = haloText === undefined ? undefined : Number(haloText);
assert.ok(inputHalo === undefined || (fourInputs && Number.isInteger(inputHalo) && inputHalo >= 16 && inputHalo <= 256 &&
  String(inputHalo) === haloText));
const inputGap = inputHalo ?? 16;
const threeInputLoop = process.env.AS_SIMD_INPUT_SPANS === "3";
const thresholdText = process.env.AS_SIMD_BYTE_THRESHOLD;
const byteThreshold = thresholdText === undefined ? undefined : Number(thresholdText);
if (byteThreshold !== undefined)
  assert.ok(Number.isInteger(byteThreshold) && byteThreshold >= 0 && byteThreshold <= 255);
if (fourInputs || threeInputLoop) assert.equal(outputSpans, 1);
const outputAlias = process.env.AS_SIMD_OUTPUT_ALIAS;
const inputAlias = process.env.AS_SIMD_INPUT_ALIAS;
const prefixTailText = process.env.AS_SIMD_MAP_PREFIX_TAIL;
const prefixTail = prefixTailText === undefined ? undefined : Number(prefixTailText);
assert.ok(prefixTail === undefined || Number.isInteger(prefixTail) && prefixTail > 0 && prefixTail < length / 16 &&
  !threeInputLoop && !fourInputs && !outputAlias && !inputAlias && outputSpans === 1);
const overlapText = process.env.AS_SIMD_FORWARD_OVERLAP;
const overlap = overlapText === undefined ? undefined : Number(overlapText);
if (threeInputLoop) assert.ok(outputAlias === undefined && inputAlias === undefined && overlap === undefined);
assert.ok(overlap === undefined || (!outputAlias && !inputAlias && !fourInputs && outputSpans === 1 &&
  process.env.AS_SIMD_OUTPUT_SKEW === undefined && Number.isInteger(overlap) &&
  overlap > 0 && overlap < length && String(overlap) === overlapText));
assert.ok(inputAlias === undefined || (inputAlias === "equal" && outputAlias === undefined));
const phaseText = process.env.AS_SIMD_BUFFER_PHASE;
const phase = phaseText === undefined ? undefined : Number(phaseText);
assert.ok(phase === undefined || (Number.isInteger(phase) && phase >= 0 && phase < 64 && String(phase) === phaseText));
const skewText = process.env.AS_SIMD_OUTPUT_SKEW;
const skew = skewText === undefined ? undefined : Number(skewText);
assert.ok(skew === undefined || (phase !== undefined && outputAlias === undefined && outputSpans === 1 &&
  Number.isInteger(skew) && skew >= 0 && skew < 4096 && String(skew) === skewText));
const padding = phase === undefined ? 0 : 63;
const aliasFirst = outputAlias === "first-input";
assert.ok(outputAlias === undefined || (aliasFirst && outputSpans === 1) ||
  (outputAlias === "final-input" && outputSpans === 2));
const callsPerRound = Math.max(1, Math.floor(roundBytes / length));
assert.ok(corpus.length, "the benchmark payload is empty");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const provenance = {
  ...hostSnapshot(),
  inputSha256: hash(corpus),
  moduleSha256: [],
};
if (outputAlias) provenance.outputAlias = outputAlias;
if (inputAlias) provenance.inputAlias = inputAlias;
if (overlap !== undefined) provenance.forwardOverlap = overlap;
if (fourInputs) provenance.inputSpans = 4;
if (inputHalo !== undefined) provenance.inputHalo = inputHalo;
if (threeInputLoop) provenance.inputSpans = 3;
if (prefixTail !== undefined) provenance.mapPrefixTail = prefixTail;
if (phase !== undefined) provenance.bufferPhases = [];
if (skew !== undefined) {
  provenance.outputPhases = [];
  provenance.outputSkew = skew;
}
const variants = [];
for (const path of [baseline, candidate]) {
  const wasm = readFileSync(path);
  provenance.moduleSha256.push(hash(wasm));
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const exports = instance.exports;
  const threeInputs = threeInputLoop || outputSpans === 2 &&
    Object.entries(exports).some(([name, fn]) => !name.startsWith("__") && typeof fn === "function" && fn.length === 6);
  const inputBytes = fourInputs ? length * 4 + inputGap * 3 + (inputHalo ?? 0) :
    threeInputs ? length * 3 + 32 : length * 2 + 16 + (overlap ?? 0);
  const outputOffset = overlap ??
    (fourInputs ? (inputBytes + 63) & ~63 : threeInputs ? inputBytes : length * 3) + (skew ?? 0);
  const capacity = Math.max(inputBytes, outputOffset + outputSpans * length) + 65536;
  const allocation = capacity + padding;
  const start = exports.__new
    ? exports.__pin(exports.__new(allocation, 1))
    : exports.memory.grow(Math.ceil(allocation / 65536)) * 65536;
  const base = phase === undefined ? start : start + ((phase - start) & 63);
  if (phase !== undefined) provenance.bufferPhases.push(base & 63);
  if (skew !== undefined) provenance.outputPhases.push((base + outputOffset) & 63);
  const view = () => new Uint8Array(exports.memory.buffer, base, capacity);
  const bytes = view();
  for (let i = 0; i < inputBytes; i++)
    bytes[i] = corpus[i % corpus.length];
  const originalInput = overlap !== undefined ? bytes.slice(0, inputBytes) :
    outputAlias ? bytes.slice(0, length) : undefined;
  const resetInput = () => { if (originalInput) view().set(originalInput); };
  variants.push({ exports, base, view, resetInput, outputOffset });
}
for (const [name, fn] of Object.entries(variants[0].exports)) {
  if (typeof fn !== "function" || name.startsWith("__")) continue;
  if (inputAlias || fourInputs) assert.equal(fn.length, fourInputs ? 6 : 4, name);
  if (threeInputLoop) assert.equal(fn.length, 5, name);
  if (prefixTail !== undefined) assert.equal(fn.length, 5, name);
  if (outputAlias) assert.equal(fn.length, aliasFirst ? 4 : 5, name);
  if (overlap !== undefined) assert.equal(fn.length, 4, name);
  if (byteThreshold !== undefined) assert.equal(fn.length, 4, name);
  const calls = variants.map(({ exports, base, outputOffset }) => {
    const blocks = length / 16;
    const dst = base + outputOffset;
    const secondSource = inputAlias ? base : base + length + inputGap + (overlap ?? 0);
    switch (fn.length) {
      case 2: return () => exports[name](base, blocks);
      case 3: return () => exports[name](dst, base, blocks);
      case 4: return () => exports[name](aliasFirst ? base : dst, base, byteThreshold ?? secondSource, blocks);
      case 5:
        if (prefixTail !== undefined) return () => exports[name](dst, base, secondSource, blocks, blocks - prefixTail);
        if (threeInputLoop) return () => exports[name](dst, base, secondSource, secondSource + length + 16, blocks);
        assert.equal(outputSpans, 2, name);
        return () => exports[name](outputAlias ? base : dst, dst + length, base, secondSource, blocks);
      case 6:
        if (fourInputs) {
          const third = base + 2 * (length + inputGap);
          return () => exports[name](dst, base, secondSource, third, third + length + inputGap, blocks);
        }
        if (outputSpans === 2) {
          const thirdSource = secondSource + length + 16;
          return () => exports[name](dst, dst + length, base, secondSource, thirdSource, blocks);
        }
        assert.equal(outputSpans, 3, name);
        return () => exports[name](dst, dst + length, dst + length * 2, base, secondSource, blocks);
      case 7:
        assert.equal(outputSpans, 4, name);
        return () => exports[name](dst, dst + length, dst + length * 2, dst + length * 3, base, secondSource, blocks);
      default: throw new Error(`unsupported benchmark arity for ${name}`);
    }
  });
  const outputs = variants.map(({ view, resetInput, outputOffset }, i) => {
    resetInput();
    if (overlap === undefined) view().fill(0, outputOffset);
    const value = calls[i]();
    return [value, view().slice(outputOffset, outputOffset + length * outputSpans),
      outputAlias ? view().slice(0, length) : undefined];
  });
  assert.deepEqual(outputs[0], outputs[1], name);
  const samples = [];
  const warmup = Number(process.env.AS_SIMD_BENCH_WARMUP ?? 2);
  assert.ok(Number.isInteger(warmup) && warmup >= 0 && warmup <= 256);
  for (let round = -warmup; round < 9; round++) {
    const elapsed = [];
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      variants[i].resetInput();
      const start = performance.now();
      for (let k = 0; k < callsPerRound; k++) calls[i]();
      elapsed[i] = performance.now() - start;
    }
    if (round >= 0) samples.push(elapsed);
  }
  const ratios = samples.map(([a, b]) => a / b).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      name,
      arch: process.arch,
      length,
      callsPerRound,
      ...(byteThreshold === undefined ? {} : { byteThreshold }),
      ...(warmup === 2 ? {} : { warmup }),
      ...provenance,
      median: ratios[4],
      samples,
    }),
  );
}
