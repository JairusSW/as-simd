import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { VectorOptimizer } from "../lib/optimizer.js";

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
