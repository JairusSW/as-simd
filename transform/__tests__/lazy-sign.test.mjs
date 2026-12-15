import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/lazy-sign-tests";
mkdirSync(dir, { recursive: true });
const input = `${dir}/input.ts`;
writeFileSync(input, `
export function conditional(dst: usize, src: usize): i32 {
  let mask = -1;
  const value = i8x16.eq(v128.load(src), i8x16.splat(42));
  if ((mask = i8x16.bitmask(value)) != 0) {
    store<i32>(dst, mask);
    return mask + 7;
  }
  store<i32>(dst, mask - 1);
  return mask - 5;
}

export function rawConditional(dst: usize, src: usize): i32 {
  let mask = -1;
  if ((mask = i16x8.bitmask(v128.load(src))) != 0) {
    store<i32>(dst, mask);
    return mask + 7;
  }
  store<i32>(dst, mask - 1);
  return mask - 5;
}

export function stop(src: usize, blocks: u32, dst: usize): i32 {
  let mask = -1;
  while (blocks--) {
    const value = i8x16.eq(v128.load(src), i8x16.splat(42));
    if ((mask = i8x16.bitmask(value)) != 0) break;
    src += 16;
  }
  store<i32>(dst, mask);
  return mask;
}

export function allEqual(a: usize, b: usize): bool {
  return i8x16.bitmask(i16x8.eq(v128.load(a), v128.load(b))) == 0xffff;
}

export function anyBelow(a: usize, b: usize): bool {
  return 0xff != i16x8.bitmask(i16x8.ge_u(v128.load(a), v128.load(b)));
}

export function mixedWidths(a: usize, b: usize): bool {
  return i16x8.bitmask(i8x16.eq(v128.load(a), v128.load(b))) == 255;
}

export function sampledDifference(a: usize, b: usize): bool {
  return 3 != i64x2.bitmask(i32x4.eq(v128.load(a), v128.load(b)));
}

export function countAlpha(a: usize, b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += u32(i32x4.bitmask(i8x16.eq(v128.load(a), v128.load(b))) == 15);
    a += 16;
    b += 16;
  }
  return count;
}

export function anyDifferent(a: usize, b: usize): bool {
  return 3 != i64x2.bitmask(i64x2.eq(v128.load(a), v128.load(b, 1)));
}

export function rawFull(a: usize): bool {
  return i16x8.bitmask(v128.load(a)) == 255;
}

export function floatsEqual(a: usize, b: usize): bool {
  return i32x4.bitmask(f32x4.eq(v128.load(a), v128.load(b))) == 15;
}

export function countTagged(a: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += u32(i16x8.bitmask(i16x8.eq(v128.load(a), i16x8.splat(42))) == 255);
    a += 16;
  }
  return count;
}

@inline function equalRecords(a: v128, b: v128, kind: i32): bool {
  if (kind == 1) return i16x8.bitmask(i16x8.eq(b, a)) == 255;
  return !v128.any_true(v128.xor(a, b));
}

@inline function partialRecords(a: v128, b: v128, kind: i32): bool {
  if (kind == 1) return i16x8.bitmask(i8x16.eq(a, b)) == 255;
  return i16x8.bitmask(i16x8.eq(a, b)) == 255;
}

export function boxed(a: usize, b: usize, kind: i32): bool {
  const first = v128.load(a);
  return equalRecords(first, v128.load(b), kind);
}

export function boxedTags(a: usize): bool {
  const tags = v128.and(v128.load(a), i16x8.splat(-1024));
  return equalRecords(tags, i32x4.splat(0xdc00d800), 1);
}

export function partial(a: usize, b: usize, kind: i32): bool {
  return partialRecords(v128.load(a), v128.load(b), kind);
}

@inline function writeSelector(dst: usize): i32 { store<i32>(dst, 1); return 1; }
export function effectful(a: usize, b: usize, dst: usize): bool {
  return equalRecords(v128.load(a), v128.load(b), writeSelector(dst));
}

export function countRecords(a: usize, b: usize, blocks: u32): u64 {
  let count: u32 = 0;
  let previous: usize = 99;
  while (blocks--) {
    const lo = load<u64>(previous = a) ^ load<u64>(b);
    const hi = load<u64>(previous, 8) ^ load<u64>(b, 8);
    count += u32((lo | hi) == 0);
    a += 16;
    b += 16;
  }
  return (u64(previous) << 32) | u64(count + blocks);
}

export function countCrossedRecords(a: usize, b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  let previous: usize = 99;
  while (blocks--) {
    const lo = load<u64>(previous = b) ^ load<u64>(a);
    const hi = load<u64>(previous, 8) ^ load<u64>(a, 8);
    count += u32((lo | hi) == 0);
    a = previous + 16;
    b += 16;
  }
  return count;
}
`);

async function build(profile, engine = "v8", simd = true) {
  const file = `${dir}/${profile}-${engine}-${simd ? "native" : "scalar"}`;
  const env = { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, AS_SIMD_GROUP_SCANS: "0" };
  if (!simd) env.AS_SIMD_WORD_IMMEDIATE_OFFSETS = "1";
  if (profile === "default") delete env.AS_SIMD_WORD_EQUALITY_BATCH;
  else env.AS_SIMD_WORD_EQUALITY_BATCH = profile === "batch" || profile === "sampled" ? "4" : "0";
  if (profile === "full" || profile === "helpers" || profile === "sampled") env.AS_SIMD_FULL_MASKS = "1";
  else if (profile === "0") env.AS_SIMD_FULL_MASKS = "0";
  else delete env.AS_SIMD_FULL_MASKS;
  if (profile === "helpers") env.AS_SIMD_WORD_EQUALITY_HELPERS = "1";
  else if (profile === "full") env.AS_SIMD_WORD_EQUALITY_HELPERS = "0";
  else delete env.AS_SIMD_WORD_EQUALITY_HELPERS;
  if (profile === "default") delete env.AS_SIMD_FAST_SIGN_TESTS;
  else env.AS_SIMD_FAST_SIGN_TESTS = profile;
  env.AS_SIMD_CROSS_WIDTH_EQUALITY = profile === "sampled" ? "1" : "0";
  execFileSync("node_modules/.bin/asc", [input, "--config", "none", simd ? "--enable" : "--disable", "simd", "-O3", "--transform", "./transform",
    "-o", `${file}.wasm`, "-t", `${file}.wat`], { env });
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${file}.wasm`), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  return { api, base, wat: readFileSync(`${file}.wat`, "utf8") };
}

const [control, lazyIf, defaultV8, defaultJsc, defaultWago, full, scalar, scalarFull, scalarHelpers, scalarDefault] = await Promise.all([
  build("0"), build("lazy-if"), build("default"), build("default", "jsc"), build("default", "wago"), build("full"),
  build("0", "v8", false), build("full", "v8", false), build("helpers", "v8", false), build("default", "v8", false),
]);
const scalarBatch = await build("batch", "v8", false);
const [nativeSampled, scalarSampled] = await Promise.all([build("sampled"), build("sampled", "v8", false)]);
const body = ({ wat }, name) => new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
assert.doesNotMatch(body(control, "conditional"), /v128\.any_true/);
assert.match(body(lazyIf, "conditional"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.equal(body(lazyIf, "rawConditional"), body(control, "rawConditional"));
assert.match(body(defaultV8, "stop"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.match(body(defaultJsc, "stop"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.doesNotMatch(body(defaultWago, "stop"), /v128\.any_true/);
assert.doesNotMatch(body(defaultV8, "conditional"), /v128\.any_true/);
assert.match(body(full, "allEqual"), /v128\.xor[\s\S]*v128\.any_true/);
assert.match(body(full, "anyBelow"), /i16x8\.all_true/);
assert.equal(body(full, "mixedWidths"), body(control, "mixedWidths"));
assert.equal(body(full, "rawFull"), body(control, "rawFull"));
assert.match(body(full, "floatsEqual"), /f32x4\.eq[\s\S]*i32x4\.all_true/);
assert.match(body(defaultWago, "countTagged"), /v128\.xor[\s\S]*v128\.any_true/);
assert.match(body(defaultV8, "countTagged"), /i16x8\.bitmask/);
assert.match(body(defaultJsc, "countTagged"), /i16x8\.bitmask/);
assert.match(body(defaultWago, "allEqual"), /i8x16\.bitmask/);
assert.match(body(scalarFull, "allEqual"), /i64\.xor[\s\S]*i64\.xor[\s\S]*i64\.or[\s\S]*i64\.eqz/);
assert.doesNotMatch(body(scalarFull, "allEqual"), /global\.set|i64\.mul/);
assert.match(body(scalarFull, "anyDifferent"), /i64\.load offset=1[\s\S]*i64\.load offset=9/);
assert.match(body(scalarFull, "mixedWidths"), /i64\.const 15\s+i64\.shr_u/);
assert.doesNotMatch(body(scalarFull, "mixedWidths"), /i64\.eqz/);
assert.match(body(scalarFull, "floatsEqual"), /f32\.eq/);
assert.match(body(scalarHelpers, "boxed"), /i64\.xor[\s\S]*i64\.xor[\s\S]*i64\.or[\s\S]*i64\.eqz/);
assert.doesNotMatch(body(scalarHelpers, "boxed"), /call.*__new/);
assert.match(body(scalarHelpers, "boxedTags"), /i64\.and[\s\S]*i64\.xor[\s\S]*i64\.eqz/);
assert.doesNotMatch(body(scalarHelpers, "boxedTags"), /call.*__new/);
assert.match(body(scalarHelpers, "partial"), /call.*__new/);
assert.equal(body(scalarDefault, "boxed"), body(scalarHelpers, "boxed"));
assert.match(body(scalarBatch, "countRecords"), /as-simd-record-batch/);
assert.match(body(scalarDefault, "countRecords"), /as-simd-record-batch/);
assert.doesNotMatch(body(scalarBatch, "countCrossedRecords"), /as-simd-record-batch/);
assert.doesNotMatch(body(scalarDefault, "countCrossedRecords"), /as-simd-record-batch/);
assert.match(body(nativeSampled, "mixedWidths"), /v128\.xor[\s\S]*v128\.and[\s\S]*v128\.any_true/);
assert.match(body(scalarSampled, "mixedWidths"), /i64\.and[\s\S]*i64\.eqz/);
assert.match(body(scalarSampled, "countAlpha"), /as-simd-record-batch/);

for (const { api, base } of [control, lazyIf, defaultV8, defaultJsc, defaultWago, full, scalar, scalarFull, scalarHelpers, scalarDefault]) {
  const bytes = new Uint8Array(api.memory.buffer);
  const data = new DataView(bytes.buffer);
  const src = base + 1, dst = base + 81;
  for (const mask of [0, 1, 0x8000, 0x8081, 0xffff]) {
    bytes.fill(0, src, src + 48);
    for (let i = 0; i < 16; i++) if (mask & (1 << i)) bytes[src + i + 16] = 42;
    assert.equal(api.conditional(dst, src + 16), mask ? mask + 7 : -5);
    assert.equal(data.getInt32(dst, true), mask ? mask : -1);
    assert.equal(api.stop(src, 3, dst), mask);
    assert.equal(data.getInt32(dst, true), mask);
    for (let i = 0; i < 8; i++) bytes[src + 2 * i + 1] = mask & (1 << i) ? 0x80 : 0x7f;
    assert.equal(api.rawConditional(dst, src), mask & 255 ? (mask & 255) + 7 : -5);
  }
  assert.equal(api.stop(src, 0, dst), -1);
  data.setInt32(dst, 0x12345678, true);
  assert.throws(() => api.conditional(dst, bytes.length - 15), WebAssembly.RuntimeError);
  assert.equal(data.getInt32(dst, true), 0x12345678);
  assert.throws(() => api.allEqual(src, bytes.length - 15), WebAssembly.RuntimeError);
  assert.throws(() => api.anyDifferent(src, bytes.length - 16), WebAssembly.RuntimeError);
  assert.throws(() => api.anyDifferent(src, -1), WebAssembly.RuntimeError);
  assert.throws(() => api.effectful(src, bytes.length - 15, dst), WebAssembly.RuntimeError);
  assert.equal(data.getInt32(dst, true), 0x12345678);
  bytes.fill(128, src, src + 32);
  assert.equal(api.effectful(src, src + 16, dst), 1);
  assert.equal(data.getInt32(dst, true), 1);
  assert.equal(api.allEqual(src, src + 16), 1);
  assert.equal(api.anyDifferent(src, src + 15), 0);
  assert.equal(api.anyBelow(src, src + 16), 0);
  assert.equal(api.rawFull(src), 1);
  for (let i = 0; i < 16; i++) {
    bytes[src + i] = 127;
    assert.equal(api.allEqual(src, src + 16), 0);
    assert.equal(api.boxed(src, src + 16, i % 2), 0);
    assert.equal(api.partial(src, src + 16, 1), i % 2 ? 0 : 1);
    assert.equal(api.anyDifferent(src, src + 15), 1);
    assert.equal(api.anyBelow(src, src + 16), 1);
    assert.equal(api.mixedWidths(src, src + 16), i % 2 ? 0 : 1);
    assert.equal(api.rawFull(src), i % 2 ? 0 : 1);
    bytes[src + i] = 128;
  }
  bytes.fill(0, src, src + 32);
  data.setFloat32(src + 4, -0, true);
  assert.equal(api.floatsEqual(src, src + 16), 1);
  data.setUint32(src + 8, 0x7fc00001, true);
  data.setUint32(src + 24, 0x7fc00001, true);
  assert.equal(api.floatsEqual(src, src + 16), 0);
  for (let i = 0; i < 24; i++) data.setUint16(src + 2 * i, i === 7 ? 0 : 42, true);
  assert.equal(api.countTagged(src, 3), 2);
  for (let i = 0; i < 16; i += 4) data.setUint32(src + i, 0xdfffd800, true);
  assert.equal(api.boxedTags(src), 1);
  data.setUint16(src + 14, 0xdbff, true);
  assert.equal(api.boxedTags(src), 0);
  assert.throws(() => api.boxedTags(bytes.length - 15), WebAssembly.RuntimeError);
}

for (const { api, base } of [control, scalar, scalarBatch, scalarDefault]) {
  const bytes = new Uint8Array(api.memory.buffer);
  const a = base + 1, b = base + 321;
  bytes.fill(0, a, b + 17 * 16);
  for (let i = 0; i < 17; i++) if (i % 2 === 0) bytes[b + 16 * i + (i % 16)] = 1;
  for (let blocks = 0; blocks <= 17; blocks++) {
    const last = blocks ? a + 16 * (blocks - 1) : 99;
    const count = (Math.floor(blocks / 2) - 1) >>> 0;
    assert.equal(api.countRecords(a, b, blocks), (BigInt(last) << 32n) | BigInt(count));
    assert.equal(api.countRecords(a, a, blocks), (BigInt(last) << 32n) | BigInt((blocks - 1) >>> 0));
    assert.equal(api.countCrossedRecords(a, b, blocks), Math.max(0, blocks - 1));
    assert.equal(api.countCrossedRecords(a, a, blocks), blocks);
  }
  assert.doesNotThrow(() => api.countRecords(a, bytes.length - 64, 4));
  assert.throws(() => api.countRecords(a, bytes.length - 63, 4), WebAssembly.RuntimeError);
  assert.throws(() => api.countRecords(a, bytes.length - 16, -1), WebAssembly.RuntimeError);
  assert.throws(() => api.countRecords(a, -8, 4), WebAssembly.RuntimeError);
}

for (const { api, base } of [control, nativeSampled, scalarSampled]) {
  const bytes = new Uint8Array(api.memory.buffer);
  const a = base + 1, b = base + 521;
  bytes.fill(0, a, b + 17 * 16);
  for (let byte = 0; byte < 16; ++byte) {
    bytes[b + byte] = 255;
    assert.equal(api.mixedWidths(a, b), Number(byte % 2 === 0));
    assert.equal(api.sampledDifference(a, b), Number(byte % 8 >= 4));
    bytes[b + byte] = 0;
  }
  for (let record = 0; record < 17; ++record) bytes[b + record * 16 + (record % 2 ? 3 : 2)] = 255;
  for (let records = 0; records <= 17; ++records)
    assert.equal(api.countAlpha(a, b, records), Math.ceil(records / 2));
  assert.throws(() => api.countAlpha(a, bytes.length - 63, 4), WebAssembly.RuntimeError);
}
console.log("SIMD mask reductions preserve hit and miss values, lane widths, and trapping loads.");
