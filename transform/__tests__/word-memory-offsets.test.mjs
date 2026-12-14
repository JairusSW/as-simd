import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-memory-offsets";
mkdirSync(dir, { recursive: true });
const source = dir + "/input.ts";
writeFileSync(
  source,
  `
export function convert(src: usize, dst: usize): void {
  const first = v128.load(src, 12);
  v128.store(dst, v128.xor(first, v128.load(src, 28)), 4);
}
export function far(src: usize, dst: usize): void {
  v128.store(dst, v128.load(src, 0xfffffffc));
}
export function expand(src: usize, dst: usize, blocks: i32): void {
  while (blocks--) {
    const lanes = v128.load8x8_u(src);
    v128.store(dst, v128.or(i16x8.shl(lanes, 2), i16x8.shr_u(lanes, 6)));
    src += 8;
    dst += 16;
  }
}
export function widen(src: usize, dst: usize): void {
  const signed = v128.load8x8_s(src, 3, 1);
  v128.store(dst, signed);
}
export function generators(src: usize, dst: usize): void {
  v128.store(dst, v128.load_ext<u8>(src, 1), 16);
  v128.store(dst, v128.load16x4_s(src, 3), 32);
  v128.store(dst, v128.load16x4_u(src, 5), 48);
  v128.store(dst, v128.load32x2_s(src, 7), 64);
  v128.store(dst, v128.load_ext<u32>(src, 9), 80);
  v128.store(dst, v128.load32_zero(src, 11), 96);
  v128.store(dst, v128.load64_zero(src, 13), 112);
  v128.store(dst, v128.load8_splat(src, 15), 128);
  v128.store(dst, v128.load16_splat(src, 17), 144);
  v128.store(dst, v128.load_splat<f32>(src, 19), 160);
  v128.store(dst, v128.load64_splat(src, 21), 176);
}
export function farWiden(src: usize, dst: usize): void {
  v128.store(dst, v128.load8x8_s(src, 0xfffffffc));
}
let addressOrder: i32;
@inline function traceAddress(ptr: usize, tag: i32): usize {
  addressOrder = addressOrder * 10 + tag;
  return ptr;
}
export function orderedWiden(src: usize, dst: usize): i32 {
  addressOrder = 0;
  v128.store(traceAddress(dst, 1), v128.load8x8_s(traceAddress(src, 2)));
  return addressOrder;
}
export function triple(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(a), y = v128.load16x4_s(b, 1), z = v128.load16x4_s(c, 2);
    v128.store(dst, i32x4.add(i32x4.add(x, y), z), 3);
    dst += 16;
    a += 8;
    b += 8;
    c += 8;
  }
}
export function repeated(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(src, 5), y = v128.load16x4_u(src, 5);
    v128.store(dst, i32x4.add(x, y));
    dst += 16;
    src += 8;
  }
}
`,
);

async function compile(name, featureArgs, offsets, entry = source) {
  const file = dir + "/" + name + ".wasm";
  const wat = dir + "/" + name + ".wat";
  execFileSync(
    "node_modules/.bin/asc",
    [
      entry,
      "--config",
      "none",
      "--runtime",
      "stub",
      "-O3",
      ...featureArgs,
      "-o",
      file,
      "-t",
      wat,
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_WORD_ARITHMETIC: "1",
        AS_SIMD_WORD_IMMEDIATE_OFFSETS: offsets ? "1" : "0",
        AS_SIMD_WIDEN_STREAM: "pairs8",
      },
    },
  );
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  return { api: instance.exports, wat: readFileSync(wat, "utf8") };
}

const native = await compile("native", ["--enable", "simd"], false);
const fallback = ["--disable", "simd", "--transform", "./transform"];
const control = await compile("control", fallback, false);
const immediate = await compile("immediate", fallback, true);
const shared = await compile(
  "shared",
  [
    ...fallback,
    "--enable",
    "threads",
    "--sharedMemory",
    "--maximumMemory",
    "4",
  ],
  true,
);
assert.match(immediate.wat, /i64\.load offset=20\b/);
assert.match(immediate.wat, /i64\.store offset=12\b/);
assert.doesNotMatch(shared.wat, /i64\.store offset=12\b/);

function run({ api }) {
  const base = api.memory.grow(1) * 65536;
  const view = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 64; i++) view[base + i] = (i * 119) & 255;
  api.convert(base, base + 19); // The output overlaps both input vectors.
  const actual = view.slice(base, base + 64);
  view.fill(0x91, view.length - 16);
  for (const [src, dst] of [
    [view.length - 23, base + 16], // high load fails
    [base, view.length - 12], // high store fails
    [0xfffffff8, base + 16], // effective source address must not wrap
    [base, 0xfffffffc], // effective destination address must not wrap
  ]) {
    assert.throws(() => api.convert(src, dst), WebAssembly.RuntimeError);
    assert.deepEqual(view.slice(base, base + 64), actual);
    assert.ok(view.slice(-16).every((byte) => byte === 0x91));
  }
  assert.throws(() => api.far(base, base + 16), WebAssembly.RuntimeError);
  assert.deepEqual(view.slice(base, base + 64), actual);
  return actual;
}
const expected = run(native);
for (const variant of [control, immediate, shared])
  assert.deepEqual(run(variant), expected);
console.log(
  "Immediate offsets preserved overlap, non-wrapping addresses, shared memory and whole-vector traps.",
);

function runConstructors({ api }) {
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const words = new DataView(api.memory.buffer);
  const dst = base + 1025;
  for (let i = 0; i < 256; ++i) bytes[base + i] = i;
  api.expand(base, base + 513, 32);
  for (let i = 0; i < 256; ++i) {
    assert.equal(words.getUint16(base + 513 + i * 2, true), (i << 2) | (i >> 6));
  }
  // Wasm calls that trap after a partial load or before a full vector
  // store may not write either output half.
  bytes.fill(0x91, bytes.length - 16);
  api.widen(bytes.length - 11, dst);
  for (let i = 0; i < 8; ++i) assert.equal(words.getInt16(dst + i * 2, true), -111);
  assert.equal(api.orderedWiden(bytes.length - 8, dst), 12);
  for (let i = 0; i < 8; ++i) assert.equal(words.getInt16(dst + i * 2, true), -111);
  api.generators(base + 113, dst);
  const output = bytes.slice(dst, dst + 192);
  for (const [src, out] of [[bytes.length - 10, dst], [0xfffffffd, dst], [base, bytes.length - 15]]) {
    assert.throws(() => api.widen(src, out), WebAssembly.RuntimeError);
  }
  assert.throws(() => api.farWiden(12, dst), WebAssembly.RuntimeError);
  assert.deepEqual(bytes.slice(dst, dst + 192), output);
  assert.ok(bytes.slice(-16).every(byte => byte === 0x91));
  return output;
}
const expectedConstructors = runConstructors(native);
for (const variant of [control, immediate, shared]) {
  assert.deepEqual(runConstructors(variant), expectedConstructors);
  const body = variant.wat.split(/\n \(func /).find(part => part.startsWith("$build/word-memory-offsets/input/expand "));
  assert.ok(body);
  assert.doesNotMatch(body, /call [^\n]*__new/);
  assert.equal(body.match(/\bi64\.load\b/g)?.length, 1);
}
console.log("Widening, splat and zero loads matched native SIMD with allocation-free pixel expansion.");

writeFileSync(
  dir + "/user-load.ts",
  `
export function marker<T>(ptr: usize, offset: usize = 0): T {
  return <T>(ptr + offset + 42);
}
`,
);
const shadowed = dir + "/shadowed.ts";
writeFileSync(
  shadowed,
  `
import { marker as load } from "./user-load";
${readFileSync(source, "utf8")}
export function marker(): u64 { return load<u64>(0); }
`,
);
const shadowedControl = await compile(
  "shadowed-control",
  fallback,
  false,
  shadowed,
);
const shadowedImmediate = await compile(
  "shadowed-immediate",
  fallback,
  true,
  shadowed,
);
assert.equal(shadowedImmediate.wat, shadowedControl.wat);
assert.equal(shadowedImmediate.api.marker(), 42n);
assert.deepEqual(run(shadowedImmediate), expected);

const paired = await compile("paired-native", ["--enable", "simd", "--transform", "./transform"], false);
function runPaired({ api }) {
  const base = api.memory.grow(1) * 65536;
  const page = new Uint8Array(api.memory.buffer, base, 65536);
  const seed = Uint8Array.from(page, (_, i) => (i * 73 + (i >>> 8)) & 255);
  return [
    ["triple", [5, 13, 2051, 4099, 129]],
    ["triple", [8193, 13, 2051, 4099, 128]],
    ["triple", [8193, 13, 2051, 65536 - 128 * 8 - 1, 128]],
    ["triple", [65536 - 128 * 16 - 2, 13, 2051, 4099, 128]],
    ["repeated", [8193, 2049, 129]],
    ["repeated", [2049, 2055, 129]],
  ].map(([name, args]) => {
    page.set(seed);
    const pointers = args.slice(0, -1).map(value => base + value);
    let trapped = false;
    try {
      api[name](...pointers, args.at(-1));
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trapped = true;
    }
    return [trapped, page.slice()];
  });
}
assert.deepEqual(runPaired(paired), runPaired(native));
for (const [name, reads] of [["triple", 12], ["repeated", 4]]) {
  const label = "$build/word-memory-offsets/input/" + name + " ";
  const body = paired.wat.split(/\n \(func /).find(part => part.startsWith(label));
  assert.ok(body);
  const start = body.indexOf("-as-simd-widen-pairs");
  assert.ok(start >= 0);
  assert.equal(body.slice(start, body.indexOf("br_if", start)).match(/\bv128\.load\b/g)?.length, reads);
}
console.log("Paired widening supports multiple cursors and shares repeated signed and unsigned reads.");
