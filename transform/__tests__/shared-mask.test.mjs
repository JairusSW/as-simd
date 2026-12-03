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
async function compile(optimize) {
  const module = b.parseText(wat);
  module.setFeatures(b.Features.SIMD128);
  if (optimize) {
    const optimizer = new VectorOptimizer(module);
    optimizer.run();
    assert.equal(optimizer.rewrites, 7);
  }
  assert.ok(module.validate());
  const { instance } = await WebAssembly.instantiate(module.emitBinary());
  module.dispose();
  return instance.exports;
}
const before = await compile(false),
  after = await compile(true);
const a = new Uint8Array(before.memory.buffer, 0, 16);
const c = new Uint8Array(after.memory.buffer, 0, 16);
for (let mask = 0; mask < 65536; mask++) {
  for (let i = 0; i < 16; i++)
    a[i] = c[i] = ((mask >>> i) & 1) * 128 + ((mask + 43 * i) & 127);
  for (const name of Object.keys(after))
    if (name !== "memory")
      assert.equal(after[name](), before[name](), name + " " + mask);
}
console.log(
  "Shared mask and sentinel reductions preserved every lane pattern and fallback.",
);
