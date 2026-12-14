import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/horizontal-extrema-tests";
mkdirSync(dir, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const target = { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" };
const fixture = "corpora/horizontal-extrema/index.ts";
const negative = `${dir}/observed.ts`;
writeFileSync(negative, `
export function observedMinimum(dst: usize, src: usize, blocks: u32): void {
  let result: u32 = u32.MAX_VALUE;
  while (blocks--) {
    const x = v128.load(src);
    const a = min<u32>(i32x4.extract_lane(x, 0), i32x4.extract_lane(x, 1));
    const b = min<u32>(i32x4.extract_lane(x, 2), i32x4.extract_lane(x, 3));
    result = min<u32>(result, min<u32>(a, b));
    store<u32>(dst, result);
    dst += 4;
    src += 16;
  }
}
`);
function build(source, name, extra = {}, features = ["--enable", "simd"], indexed = false) {
  const wasm = `${dir}/${name}.wasm`;
  const wat = `${dir}/${name}.wat`;
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", ...features, "-O3",
    "--use", "HAND=0", ...(indexed ? ["--use", "INDEXED=1"] : []),
    "--exportRuntime", "--transform", "./transform", "-o", wasm, "-t", wat],
  { env: { ...target, ...extra } });
  return { wasm, wat };
}

const prior = build(fixture, "prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
const tuned = build(fixture, "tuned");
const text = readFileSync(tuned.wat, "utf8");
assert.match(text, /i32x4\.min_u/);
assert.match(text, /i16x8\.max_s/);
assert.match(text, /i8x16\.max_u/);
execFileSync(process.execPath, ["corpora/horizontal-extrema/check.mjs", prior.wasm, tuned.wasm], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", prior.wasm, tuned.wasm], { stdio: "inherit" });
const observed = build(negative, "observed");
const observedPrior = build(negative, "observed-prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
assert.deepEqual(readFileSync(observed.wasm), readFileSync(observedPrior.wasm));

const scalar = ["--disable", "simd"];
const packed = { AS_SIMD_WORD_HORIZONTAL_EXTREMA: "direct32" };
const wordPrior = { AS_SIMD_WORD_HORIZONTAL_EXTREMA: "0" };
const word = build(fixture, "packed", packed, scalar);
assert.doesNotMatch(readFileSync(word.wat, "utf8"), /call .*__new\b/);
execFileSync(process.execPath, ["corpora/horizontal-extrema/check.mjs", word.wasm], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", prior.wasm, word.wasm], { stdio: "inherit" });

const shared = [...scalar, "--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
const threadPrior = build(fixture, "thread-prior", wordPrior, shared);
const threadWord = build(fixture, "thread-packed", packed, shared);
assert.deepEqual(readFileSync(threadPrior.wasm), readFileSync(threadWord.wasm));
const wordObserved = build(negative, "word-observed", packed, scalar);
const wordObservedPrior = build(negative, "word-observed-prior", wordPrior, scalar);
assert.deepEqual(readFileSync(wordObserved.wasm), readFileSync(wordObservedPrior.wasm));

const inline = `${dir}/inline.ts`;
writeFileSync(inline, `
export function minimum(dst: usize, src: usize, blocks: u32): u32 {
  let result = load<u32>(dst, 4);
  while (blocks--) {
    const x = v128.load(src);
    const a = min<u32>(i32x4.extract_lane(x, 0), i32x4.extract_lane(x, 1));
    const b = min<u32>(i32x4.extract_lane(x, 2), i32x4.extract_lane(x, 3));
    result = min<u32>(result, min<u32>(a, b));
    src += 16;
  }
  store<u32>(dst, result);
  return u32(src) * 73 + blocks;
}
`);
const inlineNative = build(inline, "inline-native", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
const inlinePacked = build(inline, "inline-packed", packed, scalar);
assert.doesNotMatch(readFileSync(inlinePacked.wat, "utf8"), /call .*__new\b/);
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", inlineNative.wasm, inlinePacked.wasm],
  { stdio: "inherit" });

const indexedPrior = build(fixture, "indexed-prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" }, undefined, true);
const indexedNative = build(fixture, "indexed-native", {}, undefined, true);
const indexedText = readFileSync(indexedNative.wat, "utf8");
for (const op of [/i32x4\.min_u/, /i16x8\.max_s/, /i8x16\.max_u/]) assert.match(indexedText, op);
const indexedPacked = build(fixture, "indexed-packed", packed, scalar, true);
assert.doesNotMatch(readFileSync(indexedPacked.wat, "utf8"), /call .*__new\b/);
execFileSync(process.execPath, ["corpora/horizontal-extrema/check.mjs",
  indexedPrior.wasm, indexedNative.wasm, indexedPacked.wasm], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs",
  indexedPrior.wasm, indexedNative.wasm, indexedPacked.wasm], { stdio: "inherit" });
const indexedThreadPrior = build(fixture, "indexed-thread-prior", wordPrior, shared, true);
const indexedThreadWord = build(fixture, "indexed-thread-tuned", packed, shared, true);
assert.deepEqual(readFileSync(indexedThreadPrior.wasm), readFileSync(indexedThreadWord.wasm));

const indexedInline = `${dir}/indexed-inline.ts`;
const indexedSource = readFileSync(inline, "utf8")
  .replace("while (blocks--) {", "for (let i: u32 = 0; i < blocks; i++) {")
  .replace("const x = v128.load(src);", "const offset: usize = usize(i) << 4; const x = v128.load(src + offset);")
  .replace("    src += 16;", "");
writeFileSync(indexedInline, indexedSource);
const inlineIndexedNative = build(indexedInline, "indexed-inline-native", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
const inlineIndexedPacked = build(indexedInline, "indexed-inline-packed", packed, scalar);
assert.doesNotMatch(readFileSync(inlineIndexedPacked.wat, "utf8"), /call .*__new\b/);
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs",
  inlineIndexedNative.wasm, inlineIndexedPacked.wasm], { stdio: "inherit" });

const narrowOffset = `${dir}/indexed-narrow-offset.ts`;
writeFileSync(narrowOffset, indexedSource.replace("const offset: usize = usize(i) << 4;",
  "const offset: u16 = u16(usize(i) << 4);"));
const narrowPrior = build(narrowOffset, "indexed-narrow-prior", wordPrior, scalar);
const narrowTuned = build(narrowOffset, "indexed-narrow-tuned", packed, scalar);
assert.deepEqual(readFileSync(narrowPrior.wasm), readFileSync(narrowTuned.wasm));

const loadedBound = `${dir}/indexed-loaded-bound.ts`;
writeFileSync(loadedBound, indexedSource.replace("i < blocks", "i < load<u32>(dst, 8)"));
const boundPrior = build(loadedBound, "indexed-bound-prior", { AS_SIMD_HORIZONTAL_EXTREMA: "0" });
const boundTuned = build(loadedBound, "indexed-bound-tuned");
assert.deepEqual(readFileSync(boundPrior.wasm), readFileSync(boundTuned.wasm));
