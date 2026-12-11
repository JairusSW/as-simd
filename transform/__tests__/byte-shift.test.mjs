import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { narrowByteShift } from "../lib/byte-shift.js";

const m = new binaryen.Module();
m.setFeatures(binaryen.Features.SIMD128);
m.setMemory(1, 1, "memory");
const dst = () => m.i32.const(16);
const load = () => m.v128.load(0, 1, m.i32.const(0));

const variants = [];
for (const [wide, lane] of [[16, m.i16x8], [32, m.i32x4], [64, m.i64x2]]) {
  for (const op of ["shr_s", "shr_u", "shl"]) {
    for (let bits = 1; bits <= 7; bits++) {
      const left = op === "shl";
      const mask = left ? (255 << bits) & 255 : 255 >>> bits;
      const splat = m.v128.const(Array(16).fill(mask));
      const shifted = lane[op](load(), m.i32.const(wide + bits));
      const expr = bits % 2 ? m.v128.and(shifted, splat) : m.v128.and(splat, shifted);
      const optimized = narrowByteShift(m, expr);
      assert.notEqual(expr, optimized);
      const name = "shift_" + wide + "_" + op + "_" + bits;
      m.addFunction(name, binaryen.none, binaryen.none, [], m.v128.store(0, 1, dst(), optimized));
      m.addFunctionExport(name, name);
      variants.push({ name, mask, bits, left });
    }
  }
}
const bad = [
  m.v128.and(m.i16x8.shr_u(load(), m.i32.const(8)), m.i8x16.splat(m.i32.const(15))),
  m.v128.and(m.i32x4.shr_s(load(), m.i32.const(4)), m.i8x16.splat(m.i32.const(31))),
  m.v128.and(m.i64x2.shl(load(), m.i32.const(2)), m.i8x16.splat(m.i32.const(248))),
  m.v128.and(m.i16x8.shr_u(load(), m.local.get(0, binaryen.i32)), m.i8x16.splat(m.i32.const(15))),
];
for (const expr of bad) assert.equal(narrowByteShift(m, expr), expr);
assert.ok(m.validate());
const { exports: e } = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary()));
m.dispose();
const bytes = new Uint8Array(e.memory.buffer);
for (let value = 0; value < 256; value++) {
  for (let pattern = 0; pattern <= 32; pattern++) {
    for (let i = 0; i < 16; i++) bytes[i] = value + i * (pattern | 1);
    for (const { name, mask, bits, left } of variants) {
      e[name]();
      for (let i = 0; i < 16; i++) {
        const byte = bytes[i];
        assert.equal(bytes[16 + i], (left ? byte << bits : byte >>> bits) & mask);
      }
    }
  }
}
console.log("Byte shift narrowing preserved sign, constant counts, and lane boundaries.");
