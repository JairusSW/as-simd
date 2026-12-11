import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { lowerFloatClamp } from "../lib/float-clamp.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const input = () => m.v128.load(0, 1, m.i32.const(0));
const broadcast = value => m.f32x4.splat(m.f32.const(value));

for (const [name, bias, upper] of [["plain", 0, 1], ["biased", 0.125, 2], ["subnormal", 0, 2 ** -149]]) {
  const value = bias ? m.f32x4.add(broadcast(bias), input()) : input();
  const original = m.f32x4.min(broadcast(upper), m.f32x4.max(broadcast(0), value));
  const lowered = lowerFloatClamp(m, original);
  assert.notEqual(lowered, original, name);
  assert.equal(b.getExpressionInfo(lowered).op, bias ? b.PMinVecF32x4 : b.AddVecF32x4, name);
  m.addFunction(name, b.none, b.none, [], m.v128.store(0, 1, m.i32.const(16), lowered));
  m.addFunctionExport(name, name);
}
const negativeZero = m.f32x4.min(m.f32x4.max(input(), broadcast(-0)), broadcast(1));
const variableBound = m.f32x4.min(m.f32x4.max(input(), broadcast(0)), input());
for (const original of [negativeZero, variableBound]) assert.equal(lowerFloatClamp(m, original), original);

assert.ok(m.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
m.dispose();
const view = new DataView(api.memory.buffer);
const edges = [
  0, 0x80000000, 1, 0x80000001, 0x007fffff, 0x807fffff,
  0x3f7fffff, 0x3f800000, 0x3f800001, 0xbe000000,
  0x7f800000, 0xff800000, 0x7f800001, 0xff800001,
  0x7fc00000, 0xffc00000, 0x7fc12345, 0xffc54321,
];
let state = 0x2c9277b5;
for (let i = 0; i < 16384; i++) {
  for (let lane = 0; lane < 4; lane++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    view.setUint32(4 * lane, edges[4 * i + lane] ?? state, true);
  }
  for (const [name, bias, upper] of [["plain", 0, 1], ["biased", 0.125, 2], ["subnormal", 0, 2 ** -149]]) {
    api[name]();
    for (let lane = 0; lane < 4; lane++) {
      const value = view.getFloat32(4 * lane, true);
      const expected = Math.min(Math.max(Math.fround(value + bias), 0), upper);
      const result = view.getUint32(16 + 4 * lane, true);
      if (Number.isNaN(expected)) {
        assert.equal(result & 0x7fc00000, 0x7fc00000, `${name} quiet NaN`);
        if ((view.getUint32(4 * lane, true) & 0x7fffffff) === 0x7fc00000)
          assert.equal(result & 0x7fffffff, 0x7fc00000, `${name} canonical NaN`);
      } else {
        assert.ok(Object.is(view.getFloat32(16 + 4 * lane, true), expected), `${name} ${value}`);
      }
    }
  }
}
console.log("Float clamps preserved rounded lane values, signed zero, and NaN semantics.");
