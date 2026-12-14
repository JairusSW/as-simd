import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";

const [dir, mode, suite] = process.argv.slice(2);
const nativeSchedules = {
  "scalar-batches": ["packed-control", "scalar-calls", "scalar-local", "scalar-pair", "control-wago", "control-jsc", "auto-v8", "auto-wago", "auto-jsc"],
  "scalar-arm64": ["packed-control", "arm-calls", "arm-local"],
  "scalar-portable": ["packed-control", "portable-default", "portable-local"],
  schedule: ["stages", "quarters", "swizzle", "shift", "mixed"],
  pressure: ["scratch", "scratch4", "shift8", "shift16"],
  rotate: ["shift8", "rotate-auto-0", "rotate-auto-1"],
  transpose: ["direct-shuffle", "load-lanes", "target-control", "exact-batch", "auto-batch"],
  "batch-tree": ["target-control", "hand-tree", "auto-tree"],
  "batch-partial": ["target-control", "hand-partial", "auto-partial"],
  "batch-partial-boundary": ["target-control", "hand-partial", "auto-partial"],
  "batch-pair": ["target-control", "hand-pair", "pair-exact", "pair-packed", "auto-pair"],
  "batch-pair-tail": ["target-control", "hand-pair", "tail-prefix", "tail-suffix"],
  "batch-parents": ["target-control", "parent-pair", "parent-columns"],
  "batch-remainder": ["target-control", "hand-remainder", "remainder-scalar", "remainder-mixed"],
  "batch-remainder-default": ["target-control", "hand-remainder", "remainder-auto"],
  "batch-three": ["target-control", "hand-three", "auto-three"],
  columns: ["lane-loads", "message-shuffle", "stationary-b"],
  "columns-auto": ["lane-loads", "tail-columns", "auto-control", "auto-columns", "auto-tail"],
};
const profiles = ["plain-simd", "upstream-swar", ...(nativeSchedules[suite] ?? ["optimized-simd"])];
const checkPolyfill = mode === "check-polyfill";
if (checkPolyfill || suite === "all") profiles.push("polyfill", "optimized-swar");
if (suite === "shuffles" || suite === "word-values") profiles.push("boxed-shuffle", "packed-shuffle", "constant-shuffle");
if (suite === "word-values") profiles.push("word-values");
if (suite === "assignments") profiles.push("word-values", "assignments");
if (["reuse", "locals", "scopes"].includes(suite)) profiles.push("assignments", "reuse-results");
if (suite === "locals" || suite === "scopes") profiles.push("word-locals");
if (suite === "scopes") profiles.push("word-locals-inline", "word-locals-scoped");
if (suite === "scratch") profiles.push("word-locals-scoped", "word-locals-scratch-expose", "word-locals-scratch-1");
if (suite === "arithmetic") profiles.push("word-locals-scratch-1", "word-add32-fused", "word-add32-lanes", "word-add32-carry", "word-rotate32");
if (suite === "combined") profiles.push("word-locals-scratch-1", "word-add32-lanes", "word-add32-carry", "word-rotate32", "word-lanes-rotate", "word-carry-rotate");
if (suite === "offsets") profiles.push("word-lanes-rotate", "word-carry-rotate", "word-lanes-offsets", "word-carry-offsets");
if (suite === "privacy") profiles.push("word-private-base", "word-private-expose", "word-private-inline", "word-private-expose-masks", "word-private-masks");
const maxSize = 1024 * 1024;
const input = Uint8Array.from({ length: maxSize }, (_, i) => i % 251);
const variants = [];
for (const name of profiles) {
  const wasm = readFileSync(dir + "/" + name + ".wasm");
  const { instance } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
  const { memory, hash, __new, __pin } = instance.exports;
  const pages = Math.ceil((maxSize + 32) / 65536);
  // The polyfill allocates vector objects. Reserve its buffers through the
  // AssemblyScript allocator so the heap cannot reuse their address range.
  const start = __new ? __pin(__new(maxSize + 32, 1)) : memory.grow(pages) * 65536;
  new Uint8Array(memory.buffer).set(input, start);
  const run = size => hash(start, size, start + maxSize);
  const digest = () => Buffer.from(new Uint8Array(memory.buffer, start + maxSize, 32)).toString("hex");
  variants.push({ name, run, digest, sha256: createHash("sha256").update(wasm).digest("hex") });
}

// Published vectors plus independent @noble/hashes outputs for the timing fixture.
const expectedDigests = new Map([
  [0, "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"],
  [1024, "42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7"],
  [2049, "5f4d72f40d7a5f82b15ca2b2e44b1de3c2ef86c426c95c1af0b6879522563030"],
  [4097, "9b4052b38f1c5fc8b1f9ff7ac7b27cd242487b3d890d15c96a1c25b8aa0fb995"],
  [65536, "68d647e619a930e7b1082f74f334b0c65a315725569bdc123f0ee11881717bfe"],
  [maxSize, "74cb441fd087764ca9c3694da742ebe30cbeb3060a17009ca81825c7a8d10343"],
]);
const columns = ["columns", "columns-auto", "transpose"].includes(suite);
const handoffSizes = columns || suite?.startsWith("scalar-") ?
  [3071, 3072, 3073, 5119, 5120, 5121, 6143, 6144, 6145, 8191, 8192, 8193] : [];
const treeSizes = suite === "batch-tree" ? [8191, 8192, 8193, 12287, 12288, 12289, 16384, 20480, 24576, 28672, 32768, 65535, 65537, maxSize - 4096] : [];
const parents = suite === "batch-parents";
const remainder = suite === "batch-remainder" || suite === "batch-remainder-default";
const remainderSizes = [4096, 4097, 4608, 5119, 5120, 5121, 5632, 6144, 6145, 8193, 9216, 13312, 60416, 65536, maxSize];
if (suite === "batch-remainder-default") remainderSizes.push(66560, maxSize - 3072);
const remainderChecks = remainder && mode === "check" ? Array.from({ length: 2048 }, (_, i) => 4097 + i) : [];
const parentSizes = [3072, 3073, 4095, 4096, 8191, 8192, 8193, 65536, maxSize];
const boundary = suite === "batch-partial-boundary";
const partial = boundary || suite === "batch-partial";
const pair = suite === "batch-pair";
const pairSizes = [1024, 1536, 2047, 2048, 2049, 3072, 4096, 5120, 6144, 65536, maxSize];
const pairTail = suite === "batch-pair-tail";
const pairTailSizes = [1024, 1025, 1088, 1152, 1280, 1408, 1536, 1664, 1792, 1920, 1984, 2047, 2048,
  2049, 3072, 4096, 65536, maxSize];
const three = suite === "batch-three";
const threeSizes = [2048, 2049, 2560, 3072, 3073, 6145, 7168, 7169, 15360, 64512, 65536, maxSize];
const partialSizes = partial ? [
  3071, 3072, ...Array.from({ length: 1023 }, (_, i) => 3073 + i), 7168, 7169, 7231, 7232, 7233, 7679, 7680, 7681,
  8191, 8192, 8193, 12287, 16383, 65535, maxSize - 1,
] : [];
const threeChecks = three ? [
  ...threeSizes, ...Array.from({ length: 1024 }, (_, i) => 2049 + i),
  2111, 2112, 2113, 6144, 6208, 6209, 10243, 1047552,
] : [];
for (const size of new Set([0, 1, 63, 64, 65, 1023, 1024, 1025, 2047, 2048, 2049, 4095, 4096, 4097,
  ...handoffSizes, ...treeSizes, ...partialSizes, ...threeChecks, ...(pair ? pairSizes : []),
  ...(pairTail ? pairTailSizes : []), ...(parents ? parentSizes : []),
  ...(remainder ? remainderSizes : []), ...remainderChecks, 65536, maxSize])) {
  for (const variant of variants) variant.run(size);
  const expected = expectedDigests.get(size) ?? variants[1].digest();
  for (const variant of variants) assert.equal(variant.digest(), expected, variant.name + " at " + size);
}
if (pairTail && mode === "check") {
  // SHA-256 of the consecutive 32-byte digests from @noble/hashes 2.2.0.
  const expected = "fbe97f1ae1aff3acba695f1110ea1854e99e0238ccb67183154d567df4447613";
  for (const variant of variants) {
    const digests = createHash("sha256");
    for (let size = 1025; size < 2048; size++) {
      variant.run(size);
      digests.update(variant.digest(), "hex");
    }
    assert.equal(digests.digest("hex"), expected, variant.name);
  }
  console.log("All 1,023 partial-pair lengths matched the independent BLAKE3 digests.");
}
if (mode === "check" || checkPolyfill) {
  console.log("All BLAKE3 digests matched at chunk boundaries and both benchmark sizes.");
} else {
  assert.ok(mode === "forward" || mode === "reverse");
  if (mode === "reverse") variants.reverse();
  const provenance = { ...hostSnapshot(), arch: process.arch, order: mode };
  const sizes = remainder ? remainderSizes : pairTail ? pairTailSizes : pair ? pairSizes : three ? threeSizes : parents ? parentSizes :
    boundary ? [64, 1024, 2047, 2048, 2049, 3071, 3072, 3073, 4095, 4096, 8191, 8192, 65536, maxSize] :
    partial ? [3073, 3584, 4095, 4096, 7679, 8191, 8192, 8193, 12287, 65535, maxSize - 1] :
    suite === "batch-tree" ? [4096, 8191, 8192, 8193, 12288, 16384, 20480, 65536, maxSize] :
    columns ? [64, 1024, 4096, 65536, maxSize] : [65536, maxSize];
  if (suite === "transpose") sizes.splice(2, 0, 2048);
  for (const size of sizes) {
    const calls = Math.min(8192, Math.ceil((2 * 1024 * 1024) / size));
    const samples = variants.map(() => []);
    for (let round = 0; round < 11; round++) {
      for (let i = 0; i < variants.length; i++) {
        const index = (i + round) % variants.length;
        const start = performance.now();
        for (let j = 0; j < calls; j++) variants[index].run(size);
        if (round >= 2) samples[index].push(performance.now() - start);
      }
    }
    variants.forEach(({ name, sha256 }, i) => {
      const median = [...samples[i]].sort((a, b) => a - b)[4];
      console.log(JSON.stringify({ ...provenance, name, size, calls, sha256, samples: samples[i], median }));
    });
  }
}
