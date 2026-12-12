import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-values-tests";
mkdirSync(dir, { recursive: true });
const path = dir + "/input.ts";
const widths = [8, 16, 32, 64];
writeFileSync(path, `
import { i32x4_swar } from "../../assembly/v128/lanes";

const buffer = memory.data(64);
export function space(): usize { return buffer; }
` + widths.map(width => {
  const ns = "i" + width + "x" + 128 / width;
  return `
export function mix${width}(n: i32, m: i32): void {
  const v = v128.load(buffer);
  const sum = ${ns}.add(v, v128.load(buffer + 16));
  const combined = v128.or(${ns}.shr_u(sum, n), ${ns}.shl(sum, m));
  v128.store(buffer + 32, v128.xor(combined, v));
}
`;
}).join("") + `
@inline
function swap(v: v128): v128 {
  return i32x4.shuffle(v, v, 1, 0, 3, 2);
}

@inline
function rotate(v: v128): v128 {
  return v128.or(i32x4.shr_u(v, 7), i32x4.shl(v, 25));
}

export function rotateAssignments(p: usize, q: usize, dst: usize): void {
  const initial = v128.load(p);
  let value = initial;
  value = i32x4.add(value, v128.load(q));
  value = rotate(value);
  v128.store(dst, value);
}

export function mixAssignments(p: usize, q: usize, dst: usize): void {
  let value = v128.load(p);
  value = v128.xor(value, v128.load(q));
  value = swap(value);
  v128.store(dst, value);
}
export function repeated(src: usize, dst: usize, count: u32): void {
  let v = v128.load(src);
  const key = v128.load(src + 16);
  while (count--) {
    v = i32x4.add(v, key);
    v = rotate(v);
  }
  v128.store(dst, v);
}

export function loopInitializer(src: usize, dst: usize, count: u32): void {
  let v = v128.load(src);
  const key = v128.load(src + 16);
  while (count--) {
    const sum = i32x4.add(v, key);
    v = v128.xor(sum, key);
  }
  v128.store(dst, v);
}

export function keepAlias(src: usize, dst: usize, count: u32): void {
  let v = v128.load(src);
  const key = v128.load(src + 16);
  let saved = v;
  while (count--) {
    saved = v;
    v = i32x4.add(v, key);
    v = rotate(v);
  }
  v128.store(dst, v);
  v128.store(dst, saved, 16);
}

@noinline
function opaque(v: v128, dst: usize): void {
  v128.store(dst, v);
}

export function escapingAlias(src: usize, dst: usize, count: u32): void {
  let value = v128.load(src);
  const saved = value;
  let key = v128.load(src + 16);
  while (count--) {
    value = rotate(i32x4.add(value, key));
    key = v128.xor(key, value);
  }
  opaque(saved, dst);
  v128.store(dst, key, 16);
}

let calls = 0;
function address(src: usize): usize {
  calls++;
  return src;
}
export function fromEffects(src: usize, dst: usize): i32 {
  calls = 0;
  const v = v128.load(address(src), 16);
  const repeated = i32x4.splat(++calls);
  v128.store(dst, i32x4.add(v, repeated), 16);
  return calls;
}

export function shadowed(src: usize, dst: usize, count: u32): void {
  let value = v128.load(src);
  while (count--) {
    let value = v128.load(src, 16);
    value = rotate(i32x4.add(value, value));
    v128.store(dst, value, 16);
  }
  value = rotate(value);
  v128.store(dst, value);
}

function rotateBytes(v: v128): v128 {
  return v128.shuffle<u8>(v, v, 1,2,3,0, 5,6,7,4, 9,10,11,8, 13,14,15,12);
}

export function threeAdds(src: usize, dst: usize): void {
  const a = v128.load(src);
  const b = v128.load(src, 16);
  const c = v128.load(src, 32);
  const left = i32x4.add(i32x4.add(a, b), c);
  const right = i32x4.add(a, i32x4.add(b, c));
  v128.store(dst, rotate(left));
  v128.store(dst, rotateBytes(right), 16);
}

export function trapAfterAdd(src: usize, third: usize, dst: usize): void {
  const a = v128.load(src);
  const b = v128.load(src, 16);
  const value = i32x4.add(i32x4.add(a, b), v128.load(third));
  v128.store(dst, value);
}
export function addHigh(): u64 { return i32x4_swar.take_hi(); }

function adjust(a: v128, b: v128): v128 {
  const twice = i32x4.shl(a, 1);
  return i32x4.sub(twice, b);
}
function assemble(a: v128, b: v128): v128 {
  a = adjust(a, b);
  const reverse = adjust(b, a);
  return v128.xor(a, reverse);
}
function different(a: v128, b: v128): v128 { return i32x4.add(a, b); }
function maskFirst(a: v128, b: v128): u32 {
  return i8x16.bitmask(i8x16.eq(a, i8x16.splat(0)));
}
function maskSecond(a: v128, b: v128): u32 {
  return i8x16.bitmask(i8x16.eq(b, i8x16.splat(0)));
}
let helperEffects = 0;
function effectful(a: v128, b: v128): v128 {
  helperEffects++;
  return i32x4.sub(a, b);
}
export function applyPacked(src: usize, second: usize, dst: usize): void {
  const value = assemble(v128.load(src), v128.load(second));
  const key = v128.load(src, 16);
  v128.store(dst, assemble(value, key));
}
export function applyShadowed(src: usize, dst: usize): i32 {
  const assemble = different;
  helperEffects = 0;
  const a = v128.load(src);
  const b = v128.load(src, 16);
  v128.store(dst, assemble(a, b));
  v128.store(dst, effectful(a, b), 16);
  return helperEffects;
}
export function applyMask(src: usize, second: usize): u32 {
  return maskFirst(v128.load(src), v128.load(second));
}
export function applyShadowedMask(src: usize, second: usize): u32 {
  const maskFirst = maskSecond;
  return maskFirst(v128.load(src), v128.load(second));
}
const FACTOR: u64 = 0xff51afd7ed558ccd;
const SALT: i64 = 0x1122334455667788;
function scaleWords(a: v128): v128 {
  const scaled = i64x2.mul(a, i64x2.splat(FACTOR));
  return i64x2.add(scaled, i64x2.splat(SALT));
}
export function captureSplat(src: usize, dst: usize, FACTOR: i64): i64 {
  v128.store(dst, scaleWords(v128.load(src)));
  return FACTOR;
}
export function captureIndexedSplat(src: usize, dst: usize, block: u32): void {
  if (block) {
    const offset = usize(block) << 4;
    v128.store(dst + offset, scaleWords(v128.load(src + offset)));
  } else {
    const offset = usize(block);
    v128.store(dst + offset, scaleWords(v128.load(src + offset)));
  }
}
`);

const scalarFixture = `
function sumWords(a: v128): u32 {
  return u32((i32x4.extract_lane(a, 2) + i32x4.extract_lane(a, 0)) +
    (i32x4.extract_lane(a, 3) + i32x4.extract_lane(a, 1)));
}
function repeatedLane(a: v128): i32 {
  return i32x4.extract_lane(a, 0) + i32x4.extract_lane(a, 1) +
    i32x4.extract_lane(a, 0) + i32x4.extract_lane(a, 3);
}
export function scalarSibling(src: usize, branch: bool): u32 {
  if (branch) {
    const value = load<u32>(src);
    return value ^ 17;
  } else {
    const value = v128.load(src);
    return sumWords(i32x4.add(value, value));
  }
}
export function readLanes(src: usize, dst: usize): void {
  const value = v128.load(src);
  store<i8>(dst, i8x16.extract_lane_s(value, 13));
  store<u16>(dst, v128.extract_lane<u16>(value, 6), 1);
  store<i32>(dst, i32x4.extract_lane(value, 1), 3);
  store<i64>(dst, i64x2.extract_lane(value, 1), 7);
  store<f32>(dst, f32x4.extract_lane(value, 3), 15);
  store<f64>(dst, v128.extract_lane<f64>(value, 1), 19);
}
export function readPartialSum(src: usize): i32 {
  const value = v128.load(src);
  return repeatedLane(value);
}
let insertEffects = 0;
function nextLane(): i64 { return ++insertEffects; }
export function insertWithEffect(src: usize, dst: usize): void {
  insertEffects = 0;
  const vector = i64x2.replace_lane(v128.load(src), 1, nextLane());
  v128.store(dst, vector);
}
export function countInserts(): i32 { return insertEffects; }
` + ["i8", "i16", "i32", "i64", "f32", "f64"].map((type, i) => {
  const lanes = 128 / Number(type.slice(1));
  const ns = type + "x" + lanes;
  const lane = i % 2 ? 0 : lanes - 1;
  const replace = i % 2 ? `v128.replace_lane<${type}>` : `${ns}.replace_lane`;
  return `
export function insert_${type}(seed: ${type}, replacement: ${type}, dst: usize): void {
  const vector = ${replace}(${ns}.splat(seed), ${lane}, replacement);
  v128.store(dst, vector);
}
`;
}).join("");
writeFileSync(path, readFileSync(path, "utf8") + scalarFixture);

async function compile(profile) {
  const file = dir + "/" + profile + ".wasm";
  const native = profile === "native";
  const arithmetic = ["fused-add", "lanes", "carry", "rotate"].includes(profile);
  const locals = arithmetic || ["locals", "scopes", "helpers", "scalar-reads"].includes(profile);
  const reuse = locals || profile === "reuse";
  const assignments = reuse || profile === "assignments";
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3",
    ...(native ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"]),
    ...(["helpers", "scalar-reads"].includes(profile) ? ["--textFile", dir + "/" + profile + ".wat"] : []),
    "-o", file], {
    env: { ...process.env,
      AS_SIMD_WORD_VALUES: assignments || profile === "fused" ? "1" : "0",
      AS_SIMD_WORD_ASSIGNMENTS: assignments ? "1" : "0",
      AS_SIMD_WORD_REUSE_RESULTS: reuse ? "1" : "0",
      AS_SIMD_WORD_LOCALS: locals ? "1" : "0",
      AS_SIMD_WORD_LOCAL_SCOPES: ["scopes", "scalar-reads"].includes(profile) ? "1" : "0",
      AS_SIMD_WORD_SCALAR_READS: profile === "scalar-reads" ? "1" : "0",
      AS_SIMD_WORD_HELPERS: profile === "helpers" ? "1" : "0",
      AS_SIMD_WORD_MASK_HELPERS: ["helpers", "scalar-reads"].includes(profile) ? "1" : "0",
      AS_SIMD_WORD_ADD32: arithmetic ? profile === "fused-add" ? "fused" : profile : "",
      AS_SIMD_WORD_ROTATE32: profile === "rotate" ? "scalar" : "",
    },
  });
  const bytes = readFileSync(file);
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  return { bytes, api: instance.exports };
}
const native = await compile("native");
const scalar = await compile("scalar");
const fused = await compile("fused");
const assignments = await compile("assignments");
const reuse = await compile("reuse");
const locals = await compile("locals");
const scopes = await compile("scopes");
const helpers = await compile("helpers");
const scalarReads = await compile("scalar-reads");
const helpersText = readFileSync(dir + "/helpers.wat", "utf8");
for (const name of ["captureSplat", "captureIndexedSplat"]) {
  const capture = new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(helpersText)?.[0] ?? "";
  assert.match(capture, /i64\.mul|call \$[^\s]*\/__as_simd_words\d+/);
  assert.doesNotMatch(capture, /call \S*\/__new/);
}
assert.notDeepEqual(helpers.bytes, locals.bytes);
assert.notDeepEqual(scopes.bytes, locals.bytes);
assert.notDeepEqual(locals.bytes, reuse.bytes);
assert.notDeepEqual(reuse.bytes, assignments.bytes);
assert.notDeepEqual(assignments.bytes, fused.bytes);
assert.notDeepEqual(fused.bytes, scalar.bytes);
const input = Uint8Array.from({ length: 32 }, (_, i) => (i * 239 + 133) & 255);
const scalarReadResults = [native.api, locals.api, scalarReads.api].map(api => {
  const start = api.space();
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.set(input, start);
  api.readLanes(start, start + 32);
  assert.throws(() => api.readLanes(bytes.length - 8, start + 32), WebAssembly.RuntimeError);
  return [
    api.scalarSibling(start, 0), api.scalarSibling(start, 1),
    api.readPartialSum(start), bytes.slice(start + 32, start + 59),
  ];
});
for (const result of scalarReadResults.slice(1)) assert.deepEqual(result, scalarReadResults[0]);
const scalarReadsText = readFileSync(dir + "/scalar-reads.wat", "utf8");
for (const name of ["scalarSibling", "readLanes"]) {
  const body = new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(scalarReadsText)?.[0];
  assert.ok(body);
  assert.doesNotMatch(body, /call \S*\/__new|call \S*extract_lane/);
}
const inserted = [native.api, locals.api, scalarReads.api].map(api => {
  const start = api.space();
  const bytes = new Uint8Array(api.memory.buffer);
  const outputs = [];
  for (const type of ["i8", "i16", "i32", "i64", "f32", "f64"]) {
    if (type === "i64") api.insert_i64(0xfedcba9876543210n, 0x1122334455667788n, start);
    else api[`insert_${type}`](type.startsWith("f") ? -0 : -0x7e5a3b22, 0x39d1, start);
    outputs.push(bytes.slice(start, start + 16));
  }
  api.insertWithEffect(start, start + 32);
  assert.equal(api.countInserts(), 1);
  outputs.push(bytes.slice(start + 32, start + 48));
  assert.throws(() => api.insertWithEffect(bytes.length - 8, start + 32), WebAssembly.RuntimeError);
  assert.equal(api.countInserts(), 0);
  return outputs;
});
for (const outputs of inserted.slice(1)) assert.deepEqual(outputs, inserted[0]);
for (const type of ["i8", "i16", "i32", "i64", "f32", "f64"]) {
  const body = new RegExp(`^ \\(func \\$\\S*/insert_${type} [^]*?\\n \\)`, "m").exec(scalarReadsText)?.[0];
  assert.ok(body);
  assert.doesNotMatch(body, /call \S*\/__new|call \S*replace_lane/);
}
const shadowedCastSource = dir + "/shadowed-cast.ts";
const shadowedCastModule = dir + "/shadowed-cast.wasm";
writeFileSync(shadowedCastSource, `
function u32(x: i32): i32 { return x ^ 17; }
function sum(a: v128): i32 {
  return u32(i32x4.extract_lane(a, 0) + i32x4.extract_lane(a, 1) +
    i32x4.extract_lane(a, 2) + i32x4.extract_lane(a, 3));
}
export function check(): i32 {
  const a = i32x4.splat(1);
  return sum(a);
}
`);
execFileSync("node_modules/.bin/asc", [shadowedCastSource, "--config", "none", "-O3", "--disable", "simd",
  "--transform", "./transform", "-o", shadowedCastModule], {
  env: { ...process.env, AS_SIMD_WORD_ARITHMETIC: "1", AS_SIMD_WORD_SCALAR_READS: "1" },
});
const shadowedCast = await WebAssembly.instantiate(readFileSync(shadowedCastModule), {
  env: { abort() { throw Error("abort"); } },
});
assert.equal(shadowedCast.instance.exports.check(), 21);
function runHelpers(api) {
  const start = api.space();
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.set(input, start);
  assert.equal(api.applyShadowed(start, start + 32), 1);
  const shadowed = bytes.slice(start + 32, start + 64);
  api.applyPacked(start, start + 16, start + 32);
  const packed = bytes.slice(start + 32, start + 48);
  assert.throws(() => api.applyPacked(start, bytes.length - 8, start + 32), WebAssembly.RuntimeError);
  assert.deepEqual(bytes.slice(start + 32, start + 48), packed);
  api.applyPacked(start, start + 16, start + 1);
  assert.deepEqual(bytes.slice(start + 1, start + 17), packed);
  bytes.fill(0, start, start + 16);
  bytes.fill(255, start + 16, start + 32);
  assert.equal(api.applyMask(start, start + 16), 65535);
  assert.equal(api.applyShadowedMask(start, start + 16), 0);
  assert.throws(() => api.applyMask(start, bytes.length - 8), WebAssembly.RuntimeError);
  assert.equal(api.captureSplat(start, start + 32, 123n), 123n);
  const captured = bytes.slice(start + 32, start + 48);
  assert.throws(() => api.captureSplat(bytes.length - 8, start + 32, 456n), WebAssembly.RuntimeError);
  assert.deepEqual(bytes.slice(start + 32, start + 48), captured);
  api.captureIndexedSplat(start, start + 32, 1);
  const indexed = bytes.slice(start + 48, start + 64);
  assert.throws(() => api.captureIndexedSplat(bytes.length - 24, start + 32, 1), WebAssembly.RuntimeError);
  assert.deepEqual(bytes.slice(start + 48, start + 64), indexed);
  api.captureIndexedSplat(start, start + 32, 0);
  assert.deepEqual(bytes.slice(start + 32, start + 48), captured);
  return [shadowed, packed, captured, indexed];
}
assert.deepEqual(runHelpers(helpers.api), runHelpers(native.api));
const run = (api, width, n) => {
  const memory = new Uint8Array(api.memory.buffer);
  const start = api.space();
  memory.set(input, start);
  api["mix" + width](n, width - n);
  return memory.slice(start + 32, start + 48);
};
for (const width of widths) for (const n of [-1, 0, 1, width / 2, width - 1, width, 255]) {
  const expected = run(native.api, width, n);
  assert.deepEqual(run(scalar.api, width, n), expected);
  assert.deepEqual(run(fused.api, width, n), expected);
  assert.deepEqual(run(assignments.api, width, n), expected);
  assert.deepEqual(run(locals.api, width, n), expected);
}


for (const api of [native.api, assignments.api, locals.api]) {
  const start = api.space();
  const view = new Uint8Array(api.memory.buffer);
  view.set(input, start);
  api.mixAssignments(start, start + 16, start + 32);
  const bytes = view.slice(start + 32, start + 48);
  assert.deepEqual(bytes, Uint8Array.from({ length: 16 }, (_, i) => input[i ^ 4] ^ input[16 + (i ^ 4)]));
  assert.throws(() => api.mixAssignments(start, view.length - 8, start + 32), WebAssembly.RuntimeError);
  assert.deepEqual(view.slice(start + 32, start + 48), bytes);
}

const results = [native.api, assignments.api, locals.api].map(api => {
  const start = api.space();
  const view = new Uint8Array(api.memory.buffer);
  view.set(input, start);
  api.rotateAssignments(start, start + 16, start + 1);
  return view.slice(start + 1, start + 17);
});
assert.deepEqual(results[1], results[0]);
assert.deepEqual(results[2], results[0]);

for (const name of ["repeated", "loopInitializer", "keepAlias", "escapingAlias", "shadowed"]) for (const count of [0, 1, 2, 64]) {
  const outputs = [native.api, assignments.api, reuse.api, locals.api, scopes.api].map(api => {
    const start = api.space();
    new Uint8Array(api.memory.buffer).set(input, start);
    api[name](start, start + 32, count);
    return new Uint8Array(api.memory.buffer).slice(start + 32, start + (name.endsWith("Alias") || name === "shadowed" ? 64 : 48));
  });
  assert.deepEqual(outputs[1], outputs[0]);
  assert.deepEqual(outputs[2], outputs[0]);
  assert.deepEqual(outputs[3], outputs[0]);
  assert.deepEqual(outputs[4], outputs[0]);
}

const effects = [native.api, locals.api].map(api => {
  const start = api.space();
  api.memory.grow(1);
  const view = new Uint8Array(api.memory.buffer);
  view.set(input, start);
  assert.equal(api.fromEffects(start, start + 32), 2);
  const bytes = view.slice(start + 48, start + 64);
  assert.throws(() => api.fromEffects(start, view.length - 24), WebAssembly.RuntimeError);
  assert.deepEqual(view.slice(-8), new Uint8Array(8));
  return bytes;
});
assert.deepEqual(effects[1], effects[0]);

const arithmetic = [];
for (const profile of ["fused-add", "lanes", "carry", "rotate"]) {
  const variant = await compile(profile);
  assert.notDeepEqual(variant.bytes, locals.bytes);
  arithmetic.push(variant.api);
}
const arithmeticApis = [native.api, locals.api, ...arithmetic];
const buffers = new Map(arithmeticApis.map(api => [api, api.memory.grow(1) * 65536]));

// Include zero, negative words, maximum lanes, and two carries into a high lane.
const edge = [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];
for (let i = 0; i < 256; i++) {
  const words = Array.from({ length: 12 }, (_, j) =>
    i < edge.length ? edge[i] : j % 3 === 0 ? edge[(i + j) % edge.length] :
      Math.imul((i + 31) ^ (j + 131), 0x9e3779b9) >>> 0);
  const hash = api => {
    const buf = buffers.get(api);
    const input = new DataView(api.memory.buffer, buf, 48);
    words.forEach((word, j) => input.setUint32(j * 4, word, true));
    api.threeAdds(buf, buf + 48);
    const result = new Uint8Array(api.memory.buffer, buf + 48, 32).slice();
    if (api !== native.api) {
      assert.throws(() => api.trapAfterAdd(buf, api.memory.buffer.byteLength - 8, buf + 48), WebAssembly.RuntimeError);
      const high = BigInt((words[2] + words[6]) >>> 0) | (BigInt((words[3] + words[7]) >>> 0) << 32n);
      assert.equal(BigInt.asUintN(64, api.addHigh()), high);
    }
    return result;
  };
  const expected = hash(native.api);
  for (const api of arithmeticApis.slice(1)) assert.deepEqual(hash(api), expected);
}
