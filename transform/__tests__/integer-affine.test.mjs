import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseIntegerAffine } from "../lib/native-integer-affine.js";

const module = new b.Module();
module.setFeatures(b.Features.SIMD128);
module.setMemory(1, 1, "memory");

function pair(name, build, changed = true) {
  const input = () => module.v128.load(0, 1, module.local.get(0, b.i32));
  const original = build(input);
  const simplified = fuseIntegerAffine(module, original);
  assert.equal(simplified !== original, changed, name);
  for (const [suffix, expr] of [
    ["reference", original],
    ["fused", simplified],
  ]) {
    const id = name + suffix;
    const result = module.v128.store(
      0,
      1,
      module.local.get(1, b.i32),
      module.copyExpression(expr),
    );
    module.addFunction(id, b.createType([b.i32, b.i32]), b.none, [], result);
    module.addFunctionExport(id, id);
  }
  return b.emitText(simplified);
}

const halves = (values) =>
  module.v128.const(
    values.flatMap((value) => [value & 255, (value >> 8) & 255]),
  );
const { i8x16, i16x8, i32x4, i64x2, i32, i64 } = module;
const nonuniform = pair("nonuniform", (load) =>
  i16x8.sub(
    halves([5, 8, 13, 21, 34, 55, 89, 144]),
    i16x8.mul(
      i16x8.add(load(), halves([0, 32767, -32768, 0, 127, -128, 2000, -1234])),
      halves([255, -32768, 527, 129, -1024, -1, -765, 17]),
    ),
  ),
);
assert.equal(nonuniform.match(/i16x8\.mul/g).length, 1);
assert.doesNotMatch(nonuniform, /i16x8\.sub/);

const shift = pair("shift", (load) =>
  i8x16.shl(
    i8x16.add(i8x16.shl(load(), i32.const(17)), i8x16.splat(i32.const(-37))),
    i32.const(18),
  ),
);
assert.match(shift, /i32.const 3\b/);
const zero = pair("zero", (load) =>
  i64x2.mul(
    i64x2.add(load(), i64x2.splat(i64.const(8761801350101013107n))),
    i64x2.splat(i64.const(0n)),
  ),
);
assert.match(zero, /drop/);
pair("identity", (load) => i32x4.neg(i32x4.neg(load())));
module.addGlobal("coefficient", b.i64, false, i64.const(6364136223846793005n));
module.addGlobal("changingCoefficient", b.i64, true, i64.const(6364136223846793005n));
for (const [name, folds] of [["coefficient", true], ["changingCoefficient", false]]) {
  const factor = () => i64x2.splat(module.global.get(name, b.i64));
  pair(name, (load) => i64x2.mul(i64x2.mul(load(), factor()), factor()), folds);
}
pair(
  "dynamic",
  (load) => i16x8.add(i16x8.mul(load(), i16x8.splat(i32.const(7))), load()),
  false,
);
pair(
  "saturating",
  (load) =>
    i16x8.add_saturate_s(
      i16x8.mul(load(), i16x8.splat(i32.const(7))),
      i16x8.splat(i32.const(12000)),
    ),
  false,
);

assert.ok(module.validate());
module.optimize();
assert.ok(module.validate());
const {
  instance: { exports },
} = await WebAssembly.instantiate(module.emitBinary());
const memory = new Uint8Array(exports.memory.buffer);
let state = 29341055;
for (const name of [
  "nonuniform",
  "shift",
  "zero",
  "identity",
  "dynamic",
  "saturating",
  "coefficient",
  "changingCoefficient",
]) {
  for (let i = 0; i < 2048; i++) {
    for (let byte = 0; byte < 16; byte++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      memory[13 + byte] = state >>> 24;
    }
    exports[name + "reference"](13, 35);
    exports[name + "fused"](13, 57);
    assert.deepEqual(memory.subarray(35, 51), memory.subarray(57, 73), name);
  }
}
for (const suffix of ["reference", "fused"])
  assert.throws(
    () => exports["zero" + suffix](memory.length - 15, 0),
    WebAssembly.RuntimeError,
  );
module.dispose();
