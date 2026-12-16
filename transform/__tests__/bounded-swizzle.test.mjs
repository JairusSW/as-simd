import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { boundedSwizzle, foldNibblePopcount, lowerNibbleLookup } from "../lib/bounded-swizzle.js";

const m = new b.Module();
const x = m.local.get(0, b.v128);
const verify = (index, safe) => {
  const strict = m.i8x16.swizzle(x, index);
  const result = boundedSwizzle(m, strict);
  assert.equal(
    b.getExpressionInfo(result).op,
    safe ? b.RelaxedSwizzleVecI8x16 : b.SwizzleVecI8x16,
  );
};
for (let k = 0; k < 256; k++) {
  const limit = m.v128.const(Array(16).fill(k));
  verify(m.v128.and(x, limit), (k & 0x70) === 0);
  verify(m.v128.or(x, limit), k >= 128);
  verify(m.i8x16.min_u(x, limit), k < 16);
  verify(m.i8x16.min_s(limit, x), k < 16 || k >= 128);
  verify(m.i8x16.max_u(x, limit), k >= 128);
  verify(m.v128.const([0, 15, ...Array(14).fill(k)]), k < 16 || k >= 128);
  verify(m.i8x16.shr_s(x, m.i32.const(k)), (k & 7) >= 3);
  verify(m.i8x16.shr_u(x, m.i32.const(k)), (k & 7) >= 4);
  for (const [width, lanes] of [[16, m.i16x8], [32, m.i32x4], [64, m.i64x2]]) {
    verify(lanes.shr_u(x, m.i32.const(k)), (k & (width - 1)) >= width - 4);
    verify(lanes.shr_s(x, m.i32.const(k)), (k & (width - 1)) >= width - 5);
  }
}
verify(m.i8x16.min_s(x, m.v128.const([16, ...Array(15).fill(143)])), false);
verify(m.v128.and(x, m.v128.const([16, ...Array(15).fill(143)])), false);
verify(m.i16x8.shr_u(x, m.i32.const(4)), false);
verify(m.i8x16.shr_u(x, m.local.get(1, b.i32)), false);
verify(x, false);

const previousComposed = process.env.AS_SIMD_COMPOSED_SWIZZLES;
process.env.AS_SIMD_COMPOSED_SWIZZLES = "1";
const byteLimit = value => m.i8x16.splat(m.i32.const(value));
const source2 = m.local.get(1, b.v128);
const nibble = m.v128.and(x, byteLimit(15));
const reject = m.i8x16.gt_u(source2, byteLimit(223));
const highTag = m.v128.and(source2, byteLimit(128));
verify(m.v128.or(nibble, reject), true);
verify(m.v128.xor(nibble, highTag), true);
verify(m.v128.not(m.v128.or(nibble, reject)), true);
verify(m.i8x16.max_s(nibble, reject), true);
verify(m.v128.bitselect(byteLimit(128), nibble, reject), true);
verify(m.i8x16.shuffle(nibble, reject, [0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23]), true);
// XOR can clear the zeroing bit and leave bits 4–6 set.
verify(m.v128.xor(reject, highTag), false);
verify(m.v128.andnot(reject, highTag), false);
verify(m.v128.bitselect(byteLimit(128), nibble, source2), true);
verify(m.v128.bitselect(byteLimit(255), nibble, source2), false);
verify(m.v128.or(nibble, source2), false);

const counts = m.v128.const([0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]);
const clamp = value => m.v128.and(value, m.i8x16.splat(m.i32.const(15)));
const low = value => m.i8x16.swizzle(counts, clamp(value));
const high = value => m.i8x16.swizzle(counts, clamp(m.i16x8.shr_s(value, m.i32.const(4))));
const first = m.local.tee(0, m.v128.load(0, 1, m.i32.const(0)), b.v128);
for (const sum of [m.i8x16.add(low(x), high(x)), m.i8x16.add(high(first), low(x))]) {
  assert.equal(b.getExpressionInfo(foldNibblePopcount(m, sum)).op, b.PopcntVecI8x16);
}
const saved = m.local.tee(1, counts, b.v128);
const savedGet = m.local.get(1, b.v128);
const highIndex = m.i8x16.shr_u(x, m.i32.const(4));
const withTable = m.i8x16.add(m.i8x16.swizzle(saved, clamp(first)), m.i8x16.swizzle(savedGet, highIndex));
const foldedTable = b.getExpressionInfo(foldNibblePopcount(m, withTable));
assert.equal(foldedTable.id, b.BlockId);
assert.equal(b.getExpressionInfo(foldedTable.children[0]).value, saved);
assert.equal(b.getExpressionInfo(foldedTable.children[1]).op, b.PopcntVecI8x16);
const overwrite = m.local.tee(0, m.local.tee(1, m.v128.const(Array(16).fill(0)), b.v128), b.v128);
for (const sum of [
  m.i8x16.add(low(x), high(m.local.get(1, b.v128))),
  m.i8x16.add(low(x), low(x)),
  m.i8x16.add(low(x), high(first)),
  m.i8x16.add(low(x), m.i8x16.swizzle(counts, m.i16x8.shr_u(x, m.i32.const(4)))),
  m.i8x16.add(m.i8x16.swizzle(saved, clamp(overwrite)), m.i8x16.swizzle(savedGet, highIndex)),
]) assert.equal(foldNibblePopcount(m, sum), sum);
const unknown = m.i8x16.swizzle(counts, x);
assert.equal(lowerNibbleLookup(m, 0, unknown, true), unknown);
assert.equal(b.getExpressionInfo(lowerNibbleLookup(m, 0, low(x), true)).op, b.PopcntVecI8x16);

m.setFeatures(b.Features.SIMD128 | b.Features.RelaxedSIMD);
m.setMemory(1, 1, "memory");
const bytes = m.v128.load(0, 1, m.i32.const(0));
const table = m.v128.const(Array.from({ length: 16 }, (_, i) => 221 - 7 * i));
const cases = [
  m.i8x16.min_u(bytes, m.i8x16.splat(m.i32.const(15))),
  m.i8x16.min_s(bytes, m.i8x16.splat(m.i32.const(15))),
  m.i8x16.max_u(bytes, m.i8x16.splat(m.i32.const(128))),
  m.i16x8.shr_u(bytes, m.i32.const(12)),
  m.i32x4.shr_s(bytes, m.i32.const(27)),
  m.i64x2.shr_s(bytes, m.i32.const(59)),
  m.v128.or(m.v128.and(bytes, byteLimit(15)), m.i8x16.gt_u(bytes, byteLimit(223))),
  m.v128.xor(m.v128.and(bytes, byteLimit(15)), m.v128.and(bytes, byteLimit(128))),
  m.v128.bitselect(byteLimit(128), m.v128.and(bytes, byteLimit(15)), m.i8x16.lt_s(bytes, byteLimit(0))),
];
const body = [];
for (const [i, index] of cases.entries()) {
  const strict = m.i8x16.swizzle(table, index);
  const relaxed = boundedSwizzle(m, strict);
  assert.equal(b.getExpressionInfo(relaxed).op, b.RelaxedSwizzleVecI8x16);
  body.push(
    m.v128.store(0, 1, m.i32.const(16 + i * 32), strict),
    m.v128.store(0, 1, m.i32.const(32 + i * 32), relaxed),
  );
}
m.addFunction("check", b.none, b.none, [], m.block(null, body));
m.addFunctionExport("check", "check");
assert.ok(m.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
const memory = new Uint8Array(api.memory.buffer);
for (let base = 0; base < 256; ++base) {
  for (let i = 0; i < 16; ++i) memory[i] = base + 37 * i;
  api.check();
  for (let i = 0; i < cases.length; ++i) {
    const at = 16 + i * 32;
    assert.deepEqual(memory.subarray(at, at + 16), memory.subarray(at + 16, at + 32));
  }
}
m.dispose();
if (previousComposed === undefined) delete process.env.AS_SIMD_COMPOSED_SWIZZLES;
else process.env.AS_SIMD_COMPOSED_SWIZZLES = previousComposed;
console.log(
  "Relaxed lookup preserved zeroing indices and rejected ambiguous indices for every byte.",
);
