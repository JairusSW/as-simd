import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { recoverSignThreshold, signedSignThreshold, signThreshold } from "../lib/sign-threshold.js";
import { foldHighLaneMask, fuseVectorRange } from "../lib/vector-range.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const signedCases = [];
for (const [width, lane] of [[8, m.i8x16], [16, m.i16x8], [32, m.i32x4]]) {
  for (const [op, k, test] of [
    ["lt_s", 0, (x, y) => x < y], ["ge_s", 0, (x, y) => x >= y],
    ["gt_s", -1, (x, y) => x > y], ["le_s", -1, (x, y) => x <= y],
  ]) for (const swap of [false, true]) {
    // A swapped inequality has a different canonical boundary.
    const bound = swap ? -1 - k : k;
    const constant = lane.splat(m.i32.const(bound));
    const value = lane.splat(m.local.get(0, b.i32));
    const original = lane.bitmask(swap ? lane[op](constant, value) : lane[op](value, constant));
    const folded = signedSignThreshold(m, original);
    assert.notEqual(folded, original);
    const name = "sign" + signedCases.length;
    m.addFunction(name, b.i32, b.i32, [], folded);
    m.addFunctionExport(name, name);
    signedCases.push({ name, width, expected: x => swap ? test(bound, x) : test(x, bound) });
  }
  const unrelated = lane.bitmask(lane.le_s(lane.splat(m.local.get(0, b.i32)), lane.splat(m.i32.const(0))));
  assert.equal(signedSignThreshold(m, unrelated), unrelated);
}
const cases = [];
for (const width of [8, 16]) {
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const all = width === 8 ? 65535 : 255;
  const thresholds =
    width === 8
      ? Array.from({ length: 256 }, (_, i) => i)
      : [
          0, 1, 7, 127, 128, 255, 256, 2048, 32766, 32767, 32768, 32769, 65534,
          65535,
        ];
  for (const k of thresholds) {
    for (const [op, expected] of [
      ["ge_u", (x) => x >= k],
      ["gt_u", (x) => x > k],
      ["le_u", (x) => x <= k],
      ["lt_u", (x) => x < k],
    ]) {
      const n = lane.bitmask(
        lane[op](lane.splat(m.local.get(0, b.i32)), lane.splat(m.i32.const(k))),
      );
      const name = "c" + cases.length;
      const lowered = signThreshold(m, n);
      const recovered = recoverSignThreshold(m, b.getExpressionInfo(lowered));
      const result = recovered
        ? m.i32.or(lowered, m.i32.shl(lane.bitmask(recovered), m.i32.const(16)))
        : lowered;
      m.addFunction(name, b.i32, b.i32, [], result);
      m.addFunctionExport(name, name);
      cases.push({ name, width, all, expected, recovered: !!recovered });
    }
  }
}
const rangeCases = [];
const outsideCases = [];
for (const [width, lanes] of [[8, m.i8x16], [16, m.i16x8], [32, m.i32x4]]) {
  const limit = 2 ** width;
  for (const threshold of [2, 2 ** (width - 2), limit / 2]) {
    const mask = limit - threshold;
    for (const expected of [0, mask]) for (const op of ["eq", "ne"]) for (const mode of ["compare", "shift"]) {
      const value = lanes.splat(m.local.get(0, b.i32));
      const masked = m.v128.and(lanes.splat(m.i32.const(mask)), value);
      const original = lanes[op](lanes.splat(m.i32.const(expected)), masked);
      const lowered = foldHighLaneMask(m, original, mode);
      assert.notEqual(lowered, original);
      const name = `range${rangeCases.length}`;
      m.addFunction(name, b.i32, b.i32, [], lanes.bitmask(lowered));
      m.addFunctionExport(name, name);
      rangeCases.push({ name, width, mask, op, expected, threshold });
    }
  }
  for (const signed of [true, false]) {
    const min = signed ? -limit / 2 : 0;
    const suffix = signed ? "s" : "u";
    for (const reversed of [false, true]) for (const inclusive of [false, true]) {
      const lower = min + 3;
      const upper = min + limit - 5;
      const low = lanes.splat(m.i32.const(lower)), high = lanes.splat(m.i32.const(upper));
      const value = () => m.local.get(1, b.v128);
      const init = m.local.tee(1, lanes.splat(m.local.get(0, b.i32)), b.v128);
      const lt = lanes[(inclusive ? "le_" : "lt_") + suffix];
      const gt = lanes[(inclusive ? "ge_" : "gt_") + suffix];
      const test = reversed ? m.v128.or(gt(low, init), lt(high, value()))
        : m.v128.or(lt(init, low), gt(value(), high));
      const folded = fuseVectorRange(m, test, true, 8);
      assert.notEqual(folded, test);
      const name = `outside${outsideCases.length}`;
      m.addFunction(name, b.i32, b.i32, [b.v128], lanes.bitmask(folded));
      m.addFunctionExport(name, name);
      outsideCases.push({ name, width, min, limit, lower, upper, inclusive });
    }
  }
}
const left = m.local.get(0, b.v128), right = m.local.get(1, b.v128);
const low = m.i8x16.splat(m.i32.const(10)), high = m.i8x16.splat(m.i32.const(20));
for (const candidate of [
  m.v128.or(m.i8x16.lt_u(left, low), m.i8x16.gt_u(right, high)),
  m.v128.or(m.i8x16.lt_u(left, high), m.i8x16.gt_u(left, low)),
]) assert.equal(fuseVectorRange(m, candidate, true, 8), candidate);
const partialPrefix = m.i16x8.eq(m.v128.and(m.i16x8.splat(m.local.get(0, b.i32)),
  m.i16x8.splat(m.i32.const(0xff7f))), m.i16x8.splat(m.i32.const(0)));
assert.equal(foldHighLaneMask(m, partialPrefix, "compare"), partialPrefix);
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(m.emitBinary());
for (const { name, width, expected } of signedCases) {
  const min = -(2 ** (width - 1));
  for (const value of [min, -2, -1, 0, 1, ~min])
    assert.equal(api[name](value), expected(value) ? 2 ** (128 / width) - 1 : 0, name);
}
assert.ok(cases.some(({ width, recovered }) => width === 8 && recovered));
assert.ok(cases.some(({ width, recovered }) => width === 16 && recovered));
for (const { name, width, all, expected, recovered } of cases) {
  const f = api[name];
  const bits = recovered ? all | (all << 16) : all;
  for (let x = 0; x < 2 ** width; x++)
    assert.equal(f(x), expected(x) ? bits : 0);
}
for (const { name, width, mask, op, expected, threshold } of rangeCases) {
  const f = api[name];
  const all = 2 ** (128 / width) - 1;
  const samples = width === 8 ? Array.from({ length: 256 }, (_, i) => i) :
    [0, 1, threshold - 1, threshold, threshold + 1, mask - 1, mask, mask + 1, 2 ** width - 1];
  for (const x of samples) {
    const matches = ((mask & x) >>> 0) === expected;
    assert.equal(f(x), matches === (op === "eq") ? all : 0, `${width}-bit mask ${mask} at ${x}`);
  }
}
for (const { name, width, min, limit, lower, upper, inclusive } of outsideCases) {
  const f = api[name];
  const samples = width <= 16 ? Array.from({ length: limit }, (_, i) => i + min)
    : [min, min + 1, lower - 1, lower, lower + 1, upper - 1, upper, upper + 1, min + limit - 1];
  for (const x of samples) {
    const outside = inclusive ? x <= lower || x >= upper : x < lower || x > upper;
    assert.equal(f(x), outside ? 2 ** (128 / width) - 1 : 0, name + " at " + x);
  }
}
m.dispose();
console.log(
  "Saturating threshold masks matched every byte threshold and all halfword inputs at boundary thresholds.",
);
