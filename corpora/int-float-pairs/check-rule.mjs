import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { FloatComparisons } from "../../transform/lib/float-compare.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
m.addFunctionImport("record", "env", "record", b.i32, b.i32);
const transform = new FloatComparisons(m, { squareRoots: false, integerOperandPairs: true });
const i32 = p => m.i32.load(0, 1, p);
const i64 = p => m.i64.load(0, 1, p);
const v128 = p => m.v128.load(0, 1, p);
const short = p => m.v128.load16x4_s(0, 1, p);
const unsignedShort = p => m.v128.load16x4_u(0, 1, p);
const mask24 = p => m.v128.and(v128(p), m.i32x4.splat(m.i32.const(0x00ffffff)));
const narrowed64 = p => m.i64.load32_u(0, 1, p);
const shapes = [
  [m.f32x4, p => m.f32x4.convert_i32x4_s(short(p)), p => m.f32x4.convert_i32x4_u(unsignedShort(p)), true, true],
  [m.f32x4, p => m.f32x4.convert_i32x4_u(mask24(p)), p => m.f32x4.convert_i32x4_u(mask24(p)), true, true],
  [m.f32x4, p => m.f32x4.convert_i32x4_s(v128(p)), p => m.f32x4.convert_i32x4_s(v128(p)), true, false],
  [m.f64x2, p => m.f64x2.convert_low_i32x4_u(v128(p)), p => m.f64x2.convert_low_i32x4_u(v128(p)), true, true],
  [m.f64x2, p => m.f64x2.convert_low_i32x4_s(v128(p)), p => m.f64x2.convert_low_i32x4_u(v128(p)), true, false],
  [m.f64x2, p => m.f64x2.convert_low_i32x4_s(v128(p)), p => m.f64x2.convert_low_i32x4_u(unsignedShort(p)), true, true],
  [m.f64x2, p => m.f32x4.convert_i32x4_s(short(p)), p => m.f64x2.convert_low_i32x4_u(v128(p)), true, false],
  [m.f32x4, p => m.f64x2.convert_low_i32x4_u(mask24(p)), p => m.f64x2.convert_low_i32x4_u(mask24(p)), true, false],
  [m.f32, p => m.f32.convert_s.i32(m.i32.load16_s(0, 1, p)), p => m.f32.convert_u.i32(m.i32.load16_u(0, 1, p)), false, true],
  [m.f32, p => m.f32.convert_u.i32(i32(p)), p => m.f32.convert_u.i32(i32(p)), false, false],
  [m.f64, p => m.f64.convert_s.i32(i32(p)), p => m.f64.convert_u.i64(narrowed64(p)), false, true],
  [m.f64, p => m.f64.convert_u.i32(i32(p)), p => m.f64.convert_u.i32(i32(p)), false, true],
  [m.f64, p => m.f64.convert_s.i64(i64(p)), p => m.f64.convert_s.i64(i64(p)), false, false],
];
const fixtures = [];
for (const [ops, lhs, rhs, vector, rewrite] of shapes) {
  for (const compare of [ops.lt, ops.le, ops.gt, ops.ge, ops.eq, ops.ne]) {
    for (const reverse of [false, true]) {
      const at = offset => m.call("record", [m.i32.const(offset)], b.i32);
      const expr = reverse ? compare(rhs(at(0)), lhs(at(16))) : compare(lhs(at(0)), rhs(at(16)));
      const out = value => vector ? m.v128.store(0, 1, m.i32.const(32), value) :
        m.i32.store(0, 1, m.i32.const(32), value);
      const name = "pair" + fixtures.length;
      m.addFunction(name + "Stock", b.none, b.none, [], out(m.copyExpression(expr)));
      const fn = m.addFunction(name, b.none, b.none, [], m.nop());
      const lowered = transform.lower(expr, fn);
      assert.equal(lowered !== expr, rewrite, name);
      b._BinaryenFunctionSetBody(fn, out(lowered));
      m.addFunctionExport(name, name);
      m.addFunctionExport(name + "Stock", name + "Stock");
      fixtures.push({ name, vector });
    }
  }
}
const mismatchedLanes = m.f64x2.lt(m.f32x4.convert_i32x4_s(short(m.i32.const(0))), m.f64x2.splat(m.f64.const(0)));
const constants = new FloatComparisons(m, { squareRoots: false, integerConversions: true });
assert.equal(constants.lower(mismatchedLanes, 0), mismatchedLanes);
assert.ok(m.validate());
let reads = [], trapAt = -1;
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary(), {
  env: { record(offset) { reads.push(offset); return offset === trapAt ? 65535 : offset; } },
});
const bytes = new DataView(api.memory.buffer);
const edges = [0n, 1n, -1n, 0x7fffn, 0x8000n, 0xffffn, 0xffffffn, 0x1000000n, 0x1000001n,
  0x7fffffffn, 0x80000000n, 0xffffffffn, 0x20000000000000n, 0x20000000000001n, 1n << 63n];
for (const { name, vector } of fixtures) {
  const run = fn => {
    reads = [];
    if (trapAt < 0) api[fn]();
    else assert.throws(api[fn], WebAssembly.RuntimeError, fn);
    assert.deepEqual(reads, trapAt === 0 ? [0] : [0, 16], fn);
    return new Uint8Array(api.memory.buffer, 32, vector ? 16 : 4).slice();
  };
  for (const first of edges) for (const second of edges) {
    bytes.setBigUint64(0, BigInt.asUintN(64, first), true);
    bytes.setBigUint64(8, BigInt.asUintN(64, ~first), true);
    bytes.setBigUint64(16, BigInt.asUintN(64, second), true);
    bytes.setBigUint64(24, BigInt.asUintN(64, ~second), true);
    assert.deepEqual(run(name), run(name + "Stock"), name);
  }
  for (const offset of [0, 16]) {
    trapAt = offset;
    run(name);
    run(name + "Stock");
  }
  trapAt = -1;
}
console.log(`${fixtures.length} exact and inexact conversion pairs match stock Wasm and preserve trapping read order.`);
