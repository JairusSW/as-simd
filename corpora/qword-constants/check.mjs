import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { QwordConstantProducts } from "../../transform/lib/native-integer-affine.js";

const cases = [
  [31n, 31n, "sparse"],
  [-4097n, -4097n, "sparse"],
  [0x10101n, 0x10101n, "sparse"],
  [0x7fffffffffffffffn, 0x7fffffffffffffffn, "sparse"],
  [-0x8000000000000000n, -0x8000000000000000n, "sparse"],
  [1n, 1n, "sparse"],
  [0n, 0xffffffffn, "narrow"],
  [0x9e3779b1n, 0x85ebca77n, "narrow"],
  [0xffffffffn, 0x80000000n, "narrow"],
  [0x100000000n, 0x9e3779b1n, "unchanged"],
];
const inputs = [0n, 1n, -1n, 0xffffffffn, 0x100000001n, 0x7fffffffffffffffn, -0x8000000000000000n];
let sample = 0x6a09e667f3bcc909n;
for (let i = 0; i < 256; i++) {
  sample = BigInt.asUintN(64, ((sample ^ (sample >> 30n)) * 0xbf58476d1ce4e5b9n) + 1n);
  inputs.push(sample);
}
const kernels = cases.map(([lo, hi], i) => `
  (func $product${i} (export "product${i}") (param i64 i64)
    (v128.store (i32.const 0)
      (i64x2.mul (call $input (local.get 0) (local.get 1)) (v128.const i64x2 ${lo} ${hi}))))`);
const wat = `(module
  (memory (export "memory") 1)
  (global $calls (mut i32) (i32.const 0))
  (func (export "calls") (result i32) (global.get $calls))
  (func $input (param i64 i64) (result v128)
    (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
    (i64x2.replace_lane 1 (i64x2.splat (local.get 0)) (local.get 1)))
  ${kernels.join("\n")})`;

for (const mode of ["sparse", "narrow", "auto"]) {
  const mod = b.parseText(wat);
  mod.setFeatures(b.Features.SIMD128 | b.Features.MutableGlobals);
  new QwordConstantProducts(mod, mode).run();
  for (const [index, [lo, hi, kind]] of cases.entries()) {
    const fn = b.getFunctionInfo(mod.getFunction(`product${index}`));
    const expected = (mode === "auto" && kind !== "unchanged") || mode === kind ||
      (mode === "narrow" && lo >= 0n && hi >= 0n && lo <= 0xffffffffn && hi <= 0xffffffffn);
    assert.equal(!b.emitText(fn.body).includes("i64x2.mul"), expected, `${mode}/${index}`);
  }
  assert.equal(mod.validate(), 1);
  const { instance: { exports: api } } = await WebAssembly.instantiate(mod.emitBinary());
  mod.dispose();
  const view = new DataView(api.memory.buffer);
  let calls = 0;
  for (const [index, [lo, hi]] of cases.entries()) {
    for (const [i, low] of inputs.entries()) {
      const high = inputs[inputs.length - 1 - i];
      api[`product${index}`](low, high);
      assert.equal(view.getBigUint64(0, true), BigInt.asUintN(64, low * lo));
      assert.equal(view.getBigUint64(8, true), BigInt.asUintN(64, high * hi));
      assert.equal(api.calls(), ++calls);
    }
  }
}
console.log("Qword constants preserve 7,890 modular products and evaluate every input once.");
