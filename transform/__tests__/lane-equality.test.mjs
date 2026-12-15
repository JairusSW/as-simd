import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseLaneEquality } from "../lib/lane-equality.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory", []);

const cases = [
  { bits: 16, values: [91, 93, 123, 125] },
  { bits: 16, values: [91, 93], mask: 0xffdf },
  { bits: 16, values: [93, 125], negative: true },
  { bits: 16, values: [65534, 0, 2, 4] },
  { bits: 16, values: [91, 34, 93, 123, 125] },
  { bits: 16, values: [44, 93, 125], negative: true },
  { bits: 32, values: [7, 0x80000007], negative: true },
  { bits: 32, values: [0xfffffffe, 0, 2, 4] },
];
for (const [i, { bits, values, mask, negative }] of cases.entries()) {
  const lanes = bits === 16 ? m.i16x8 : m.i32x4;
  const compare = negative ? lanes.ne : lanes.eq;
  const combine = negative ? m.v128.and : m.v128.or;
  const matches = values.map((value, j) => {
    // A trapping read inside the first comparison must execute exactly once.
    const input = j === 0
      ? m.local.tee(1, m.v128.load(0, 1, m.local.get(0, b.i32)), b.v128)
      : m.local.get(1, b.v128);
    return compare(mask === undefined ? input : m.v128.and(input, lanes.splat(m.i32.const(mask))),
      lanes.splat(m.i32.const(value | 0)));
  });
  const original = matches.reduce((left, right) => combine(left, right));
  const replacement = fuseLaneEquality(m, original);
  assert.notEqual(replacement, original, `case ${i} did not fold`);
  const name = `case${i}`;
  m.addFunction(name, b.i32, b.i32, [b.v128], lanes.bitmask(replacement));
  m.addFunctionExport(name, name);
}

const a = m.i16x8.eq(m.local.get(0, b.v128), m.i16x8.splat(m.i32.const(93)));
const c = m.i16x8.eq(m.local.get(1, b.v128), m.i16x8.splat(m.i32.const(125)));
const unrelated = m.v128.or(a, c);
assert.equal(fuseLaneEquality(m, unrelated), unrelated);
assert.equal(m.validate(), 1);
const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
const view = new DataView(api.memory.buffer);
for (const [i, { bits, values, mask, negative }] of cases.entries()) {
  const width = bits / 8;
  const lanes = 16 / width;
  const samples = bits === 16 ? Array.from({ length: 65536 }, (_, j) => j)
    : [...values, 0, 1, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff,
      ...Array.from({ length: 1024 }, (_, j) => Math.imul(j, 0x9e3779b9) >>> 0)];
  for (const value of samples) {
    let expected = 0;
    for (let j = 0; j < lanes; ++j) {
      const lane = j % 2 === 0 ? value : (value ^ 1) >>> 0;
      if (bits === 16) view.setUint16(1 + j * width, lane, true);
      else view.setUint32(1 + j * width, lane, true);
      if (values.includes(mask === undefined ? lane : lane & mask) !== !!negative) expected |= 1 << j;
    }
    assert.equal(api[`case${i}`](1), expected);
  }
  assert.throws(() => api[`case${i}`](65521), WebAssembly.RuntimeError);
}
m.dispose();
console.log("Folded lane equality matched all halfwords, wide boundary values, and trapping input loads.");
