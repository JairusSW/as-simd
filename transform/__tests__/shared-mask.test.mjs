import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { VectorOptimizer } from "../lib/optimizer.js";
import { optimizeSwarExpressions } from "../lib/swar.js";

process.env.AS_SIMD_TARGET = "x64";
const input = "(v128.load (i32.const 0))";
const zero = "(v128.const i32x4 0 0 0 0)";
const compare = "(i8x16.lt_s " + input + " " + zero + ")";
function branch(name, predicate, bits, before = "") {
  return `(func (export "${name}") (result i32) (local $v v128)
    (if (result i32) (v128.any_true (local.tee $v ${predicate}))
      (then ${before} (i32.ctz (${bits}.bitmask (local.get $v))))
      (else (i32.const 99))))`;
}
function choose(name, lane, fallback) {
  return `(func (export "${name}") (result i32) (local $s i32)
    (select (i32.ctz (local.tee $s (${lane}.bitmask ${input})))
      (i32.const ${fallback}) (local.get $s)))`;
}
const fields = [
  branch("byte", compare, "i8x16"),
  branch("halfword", "(i16x8.ne " + input + " " + zero + ")", "i16x8"),
  branch("word", "(i32x4.ne " + input + " " + zero + ")", "i32x4"),
  branch("float", "(f64x2.lt " + input + " " + zero + ")", "i64x2"),
  branch("raw", input, "i8x16"),
  branch("mixedWidth", compare, "i16x8"),
  branch("overwrite", compare, "i8x16", "(local.set $v " + zero + ")"),
  `(func (export "branchValue") (result i32) (local $v v128)
    (block $exit (result i32)
      (drop (br_if $exit (i32.ctz (i8x16.bitmask (local.tee $v ${compare})))
                         (v128.any_true (local.get $v))))
      (i32.const 99)))`,
  choose("end16", "i8x16", 16),
  choose("end32", "i8x16", 32),
  choose("end3", "i8x16", 3),
  choose("end31", "i16x8", 31),
];
const wat = '(module (memory (export "memory") 1)' + fields.join("\n") + ")";
async function compile(optimize, words) {
  const module = b.parseText(wat);
  module.setFeatures(b.Features.SIMD128);
  if (optimize) {
    if (words) {
      process.env.AS_SIMD_TARGET = "arm64";
      process.env.AS_SIMD_FIRST_LANE_WORDS = words;
    }
    const optimizer = new VectorOptimizer(module);
    optimizer.run();
    assert.equal(optimizer.rewrites, words ? 3 : 8);
    if (words) {
      assert.equal((module.emitText().match(/i64\.ctz/g) ?? []).length, words === "packed" ? 3 : 6);
      delete process.env.AS_SIMD_FIRST_LANE_WORDS;
      process.env.AS_SIMD_TARGET = "x64";
    }
  }
  assert.ok(module.validate());
  const { instance } = await WebAssembly.instantiate(module.emitBinary());
  module.dispose();
  return instance.exports;
}
const before = await compile(false),
  variants = [await compile(true), await compile(true, "branch"), await compile(true, "packed")];
const a = new Uint8Array(before.memory.buffer, 0, 16);
const transformed = variants.map(api => [api, new Uint8Array(api.memory.buffer, 0, 16)]);
for (let mask = 0; mask < 65536; mask++) {
  for (let i = 0; i < 16; i++)
    a[i] = ((mask >>> i) & 1) * 128 + ((mask + 43 * i) & 127);
  for (const [api, bytes] of transformed) {
    bytes.set(a);
    for (const name of Object.keys(api))
      if (name !== "memory")
        assert.equal(api[name](), before[name](), name + " " + mask);
  }
}
for (const [name, laneBytes] of [["byte", 1], ["halfword", 2], ["word", 4]]) {
  for (let lane = 0; lane < 16 / laneBytes; lane++) {
    a.fill(0);
    a[lane * laneBytes] = 128;
    assert.equal(before[name](), lane);
    for (const [api, bytes] of transformed) {
      bytes.set(a);
      assert.equal(api[name](), lane);
    }
  }
}
console.log(
  "Shared mask and sentinel reductions preserved every lane pattern and fallback.",
);

function rawLaneBranch(name, mask, compareOp, inverted = false, constant = zero, prefix = "") {
  const bits = `(${mask}.bitmask (${compareOp} ${constant} (local.get $v)))`;
  return `(func (export "${name}") (result i32) (local $v v128)
    (if (result i32) (v128.any_true (local.tee $v ${input}))
      (then ${prefix} (i32.ctz ${inverted ? `(i32.xor (i32.const -1) ${bits})` : bits}))
      (else (i32.const 99))))`;
}

const rawFields = [
  rawLaneBranch("rawBytes", "i8x16", "i8x16.ne"),
  rawLaneBranch("rawHalfwords", "i16x8", "i16x8.ne"),
  rawLaneBranch("repeatedHalfwords", "i8x16", "i16x8.eq", true, "(i16x8.splat (i32.const 0))"),
  rawLaneBranch("repeatedWords", "i16x8", "i32x4.ne"),
  rawLaneBranch("rawDoublewords", "i64x2", "i64x2.eq", true, "(i64x2.splat (i64.const 0))"),
  rawLaneBranch("droppedLanes", "i16x8", "i8x16.ne"),
  rawLaneBranch("nonzeroConstant", "i32x4", "i32x4.ne", false, "(v128.const i32x4 1 1 1 1)"),
  rawLaneBranch("floatZero", "i32x4", "f32x4.ne"),
  rawLaneBranch("overwritten", "i16x8", "i16x8.ne", false, zero, `(local.set $v ${zero})`),
];
const rawWat = '(module (memory (export "memory") 1)' + rawFields.join("\n") + ")";
async function rawModule(mode) {
  const module = b.parseText(rawWat);
  module.setFeatures(b.Features.SIMD128);
  if (mode) {
    process.env.AS_SIMD_FIRST_LANE_WORDS = mode;
    const optimizer = new VectorOptimizer(module);
    optimizer.run();
    assert.equal(optimizer.rewrites, mode === "branch" ? 5 : 0);
    delete process.env.AS_SIMD_FIRST_LANE_WORDS;
  }
  assert.ok(module.validate());
  const { instance } = await WebAssembly.instantiate(module.emitBinary());
  module.dispose();
  return instance.exports;
}
const rawPlain = await rawModule(), rawBranch = await rawModule("branch");
await rawModule("packed");
const rawInput = new Uint8Array(rawPlain.memory.buffer, 0, 16);
const rawOutput = new Uint8Array(rawBranch.memory.buffer, 0, 16);
for (let bit = 0; bit <= 128; ++bit) {
  rawInput.fill(0);
  if (bit < 128) rawInput[bit >>> 3] = 1 << (bit & 7);
  rawOutput.set(rawInput);
  for (const name of Object.keys(rawBranch)) {
    if (name !== "memory") assert.equal(rawBranch[name](), rawPlain[name](), `${name} at bit ${bit}`);
  }
}
console.log("GP first-lane scans matched every bit position, including repeated mask lanes.");

const sentinelFields = [
  branch("ifByte", compare, "i8x16").replace("i32.const 99", "i32.const 16"),
  branch("rawByte", input, "i8x16").replace("i32.const 99", "i32.const 16"),
  branch("wrongMiss", compare, "i8x16"),
  `(func (export "selectHalfword") (result i32) (local $v v128)
    (select
      (i32.ctz (i16x8.bitmask (local.tee $v (i16x8.ne ${input} ${zero}))))
      (i32.const 8)
      (v128.any_true (local.get $v))))`,
  `(func (export "exitWord") (result i32) (local $v v128)
    (block $exit (result i32)
      (drop (br_if $exit (i32.ctz (i32x4.bitmask (local.tee $v (i32x4.ne ${input} ${zero}))))
                         (v128.any_true (local.get $v))))
      (i32.const 4)))`,
  `(func (export "liveVector") (result i32) (local $v v128) (local $result i32)
    (local.set $result (if (result i32) (v128.any_true (local.tee $v ${compare}))
      (then (i32.ctz (i8x16.bitmask (local.get $v))))
      (else (i32.const 16))))
    (v128.store (i32.const 16) (local.get $v))
    (local.get $result))`,
];
async function sentinelModule(optimize, count = "ctz") {
  const module = b.parseText('(module (memory (export "memory") 1)' + sentinelFields.join("\n") + ")");
  module.setFeatures(b.Features.SIMD128);
  if (optimize) {
    process.env.AS_SIMD_PACKED_LANE_COUNT = count;
    const optimizer = new VectorOptimizer(module);
    optimizer.run();
    assert.equal(optimizer.rewrites, 4);
    assert.equal((module.emitText().match(new RegExp(`i64\\.${count}`, "g")) ?? []).length, 4);
  }
  assert.ok(module.validate());
  const { instance } = await WebAssembly.instantiate(module.emitBinary());
  module.dispose();
  return instance.exports;
}
process.env.AS_SIMD_TARGET = "arm64";
process.env.AS_SIMD_PACKED_LANE_SENTINEL = "1";
const sentinelPlain = await sentinelModule(false);
const sentinelPacked = await sentinelModule(true);
const sentinelClz = await sentinelModule(true, "clz");
const sentinelApis = [sentinelPlain, sentinelPacked, sentinelClz];
const memory = sentinelApis.map(api => new Uint8Array(api.memory.buffer, 0, 32));
for (const [name, stride, miss] of [["ifByte", 1, 16], ["selectHalfword", 2, 8], ["exitWord", 4, 4], ["liveVector", 1, 16]]) {
  for (let lane = 0; lane <= miss; lane++) {
    for (const bytes of memory) {
      bytes.fill(0);
      if (lane < miss) bytes[lane * stride] = 128;
    }
    for (const api of sentinelApis) assert.equal(api[name](), lane);
    for (const bytes of memory.slice(1)) assert.deepEqual(bytes.slice(16), memory[0].slice(16));
  }
}
for (const bytes of memory) bytes.fill(1, 0, 16);
for (const api of sentinelApis) {
  assert.equal(api.rawByte(), 32);
  assert.equal(api.wrongMiss(), 99);
}
console.log("Packed lane sentinels preserved exact misses, reaching definitions and live vector locals.");

const wordCount = b.parseText(`(module
  (memory 1)
  (global $calls (mut i32) (i32.const 0))
  (func $read (param $address i32) (result i64)
    (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
    (i64.load (local.get $address)))
  (func (export "count") (param $word i64) (result i64) (i64.ctz (local.get $word)))
  (func (export "count32") (param $word i32) (result i32) (i32.ctz (local.get $word)))
  (func (export "countAt") (param $address i32) (result i64) (i64.ctz (call $read (local.get $address))))
  (func (export "countAt32") (param $address i32) (result i32) (i32.ctz (i32.wrap_i64 (call $read (local.get $address)))))
  (func (export "calls") (result i32) (global.get $calls)))`);
assert.equal(optimizeSwarExpressions(wordCount, undefined, true, "all").rewrites, 4);
assert.ok(wordCount.validate());
const { instance: { exports: counts } } = await WebAssembly.instantiate(wordCount.emitBinary());
wordCount.dispose();
assert.equal(counts.count(0n), 64n);
assert.equal(counts.count32(0), 32);
for (let bit = 0n; bit < 64n; bit++) {
  assert.equal(counts.count(1n << bit), bit);
  assert.equal(counts.count(-1n << bit), bit);
}
for (let bit = 0; bit < 32; bit++) {
  assert.equal(counts.count32(1 << bit), bit);
  assert.equal(counts.count32(-1 << bit), bit);
}
assert.equal(counts.countAt(0), 64n);
assert.equal(counts.calls(), 1);
assert.throws(() => counts.countAt(65530), WebAssembly.RuntimeError);
assert.equal(counts.calls(), 2);
assert.equal(counts.countAt32(0), 32);
assert.equal(counts.calls(), 3);
assert.throws(() => counts.countAt32(65530), WebAssembly.RuntimeError);
assert.equal(counts.calls(), 4);

const halfwordCount = b.parseText(`(module
  (memory (export "memory") 1)
  (func (export "halfword") (result i32) (local $mask i32)
    (i32.add
      (i32.ctz (local.tee $mask (i16x8.bitmask (v128.load (i32.const 0)))))
      (local.get $mask)))
  (func (export "byte") (result i32)
    (i32.ctz (i8x16.bitmask (v128.load (i32.const 0)))))
  (func (export "scalar") (param i32) (result i32) (i32.ctz (local.get 0))))`);
halfwordCount.setFeatures(b.Features.SIMD128);
assert.equal(optimizeSwarExpressions(halfwordCount, undefined, false, "halfword").rewrites, 1);
assert.equal((halfwordCount.emitText().match(/i32\.ctz/g) ?? []).length, 2);
assert.ok(halfwordCount.validate());
const { instance: { exports: halfword } } = await WebAssembly.instantiate(halfwordCount.emitBinary());
halfwordCount.dispose();
const halfwordBytes = new Uint8Array(halfword.memory.buffer, 0, 16);
for (let mask = 0; mask < 256; mask++) {
  for (let lane = 0; lane < 8; lane++) halfwordBytes[2 * lane + 1] = ((mask >>> lane) & 1) * 128;
  const first = mask ? 31 - Math.clz32(mask & -mask) : 32;
  assert.equal(halfword.halfword(), first + mask);
}
