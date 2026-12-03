import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { wholeVectorEquality } from "../../transform/lib/vector-equality.js";

const m = new b.Module();
for (const [mask, bits] of [
  [m.i8x16, 8],
  [m.i16x8, 16],
  [m.i32x4, 32],
  [m.i64x2, 64],
]) {
  for (const [eq, width] of [
    [m.i8x16, 8],
    [m.i16x8, 16],
    [m.i32x4, 32],
    [m.i64x2, 64],
  ]) {
    for (const op of [m.i32.eq, m.i32.ne])
      for (const swapped of [false, true]) {
        const pred = mask.bitmask(
          eq.eq(m.local.get(0, b.v128), m.local.get(1, b.v128)),
        );
        const full = m.i32.const((1 << (128 / bits)) - 1);
        const expr = swapped ? op(full, pred) : op(pred, full);
        assert.equal(wholeVectorEquality(m, expr) !== expr, bits <= width);
      }
  }
}
m.dispose();
const dir = "build/corpora/vector-equality/";
const modules = await Promise.all(
  ["plain", "off", "on", "late", "combined", "hand", "gp", "mix", "vectors"].map(async (name) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(dir + name + ".wasm"));
    api.memory.grow(1);
    return api;
  }),
);
const test = (operation, args) => {
  const call = (api) => {
    try {
      return api[operation](...args);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      return "trap";
    }
  };
  const expected = call(modules[0]);
  for (const api of modules.slice(1)) assert.equal(call(api), expected);
  return expected;
};
for (const api of modules) {
  const data = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 1024; i++) data[i] = i * 31;
  data.set(data.slice(1, 1 + 512), 1501);
}
for (const name of ["bytes", "words", "pixels", "ids"]) {
  assert.equal(test(name, [0, 1, 1501, 31]), 31);
  for (let bit = 0; bit < 128; bit++) {
    for (const api of modules)
      new Uint8Array(api.memory.buffer)[1501 + (bit >>> 3)] ^= 1 << (bit & 7);
    assert.equal(test(name, [0, 1, 1501, 31]), 30);
    for (const api of modules)
      new Uint8Array(api.memory.buffer)[1501 + (bit >>> 3)] ^= 1 << (bit & 7);
  }
  for (const n of [0, 1, 3, 4, 5, 7, 8, 9, 31, 32, 33])
    for (const offsets of [
      [3, 5],
      [17, 17],
      [65519, 1],
      [1, 65519],
      [0xfffffff1, 1],
    ])
      test(name, [0, ...offsets, n]);
}
for (const api of modules)
  new Uint32Array(api.memory.buffer, 4000, 32).fill(0xdfffd800);
assert.equal(test("surrogateGroups", [4000, 8]), 8);
for (const api of modules) new Uint8Array(api.memory.buffer)[4003] = 0x80;
assert.equal(test("surrogateGroups", [4000, 8]), 7);
for (const variant of ["late", "combined"])
  assert.match(readFileSync(dir + variant + ".wat", "utf8"), /as-simd-bulk/);
console.log(
  "Vector equality and late scheduling preserved every single-bit mismatch, block tails and traps.",
);
