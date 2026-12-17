import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { fuseMaskedAverage, fusePackedArithmetic } from "../lib/packed-arithmetic.js";

const m = new b.Module();
const get = (index) => m.local.get(index, b.v128);
const tee = (index, value) => m.local.tee(index, value, b.v128);
{
  const setting = process.env.AS_SIMD_CROSS_SIGN_SATURATION;
  try {
    process.env.AS_SIMD_CROSS_SIGN_SATURATION = "1";
    const lane = m.i16x8;
    const wide = m.i32x4;
    const build = (lowB, highA) => lane.narrow_i32x4_s(
      wide.add(wide.extend_low_i16x8_s(get(0)), wide.extend_low_i16x8_u(lowB)),
      wide.add(wide.extend_high_i16x8_u(get(1)), highA),
    );
    const high = () => wide.extend_high_i16x8_s(get(0));
    const good = build(get(1), high());
    assert.notEqual(fusePackedArithmetic(m, good, 0, true), good);
    for (const invalid of [
      build(get(1), wide.extend_high_i16x8_u(get(0))),
      build(tee(1, tee(0, get(2))), high()),
      build(get(1), wide.extend_low_i16x8_s(get(0))),
    ]) assert.equal(fusePackedArithmetic(m, invalid, 0, true), invalid);
  } finally {
    if (setting === undefined) delete process.env.AS_SIMD_CROSS_SIGN_SATURATION;
    else process.env.AS_SIMD_CROSS_SIGN_SATURATION = setting;
  }
}
for (const [lane, min, max, averager] of [
  [m.i8x16, b.MinUVecI8x16, b.MaxUVecI8x16, b.AvgrUVecI8x16],
  [m.i16x8, b.MinUVecI16x8, b.MaxUVecI16x8, b.AvgrUVecI16x8],
]) {
  for (const [compare, less] of [
    [lane.lt_u, true], [lane.le_u, true], [lane.gt_u, false], [lane.ge_u, false],
  ]) {
    for (const identityLeft of [false, true]) {
      for (const averageFirst of [false, true]) {
        const identity = get(identityLeft ? 0 : 1);
        const average = lane.avgr_u(get(0), get(1));
        const branches = averageFirst ? [average, identity] : [identity, average];
        const original = m.v128.bitselect(...branches, compare(get(0), get(1)));
        const fused = b.getExpressionInfo(fuseMaskedAverage(m, original));
        assert.equal(fused.op, averager);
        assert.equal(b.getExpressionInfo(fused.left).op, (identityLeft === less) === averageFirst ? max : min);
      }
    }
  }
  for (const original of [
    m.v128.bitselect(lane.avgr_u(get(0), get(1)), get(2), lane.lt_u(get(0), get(1))),
    m.v128.bitselect(lane.avgr_u(get(0), get(1)), get(0), lane.lt_s(get(0), get(1))),
    m.v128.bitselect(get(0), lane.avgr_u(tee(0, get(2)), get(1)), lane.lt_u(get(0), get(1))),
    m.v128.bitselect(lane.avgr_u(get(0), tee(1, tee(0, get(2)))), get(0), lane.lt_u(get(0), get(1))),
  ]) {
    assert.equal(fuseMaskedAverage(m, original), original);
  }
}

function expression({
  second = get(1),
  x = 1,
  y = 0,
  shift = 1,
  signed = false,
} = {}) {
  const distance = m.v128.xor(get(x), get(y));
  const half = signed ? m.i8x16.shr_s : m.i8x16.shr_u;
  return m.i8x16.sub(
    m.v128.or(get(0), second),
    half(distance, m.i32.const(shift)),
  );
}
const valid = expression();
assert.notEqual(fusePackedArithmetic(m, valid), valid);
for (const invalid of [
  expression({ second: tee(1, tee(0, get(2))) }),
  expression({ second: tee(0, get(2)) }),
  expression({ x: 2 }),
  expression({ shift: 2 }),
  expression({ signed: true }),
])
  assert.equal(fusePackedArithmetic(m, invalid), invalid);
const w = m.i16x8;
function half(extend, bias, second = get(1)) {
  return w.shr_u(
    w.add(w.splat(m.i32.const(bias)), w.add(extend(get(0)), extend(second))),
    m.i32.const(1),
  );
}
const lower = () => half(w.extend_low_i8x16_u, 1);
const narrow = (hi) => m.i8x16.narrow_i16x8_u(lower(), hi);
const widened = narrow(half(w.extend_high_i8x16_u, 1));
assert.notEqual(fusePackedArithmetic(m, widened), widened);
for (const invalid of [
  narrow(half(w.extend_high_i8x16_u, 0)),
  narrow(half(w.extend_high_i8x16_s, 1)),
  narrow(lower()),
  narrow(half(w.extend_high_i8x16_u, 1, get(2))),
  m.i8x16.narrow_i16x8_s(lower(), half(w.extend_high_i8x16_u, 1)),
])
  assert.equal(fusePackedArithmetic(m, invalid), invalid);

// Signed widening is safe only with the matching arithmetic shift and bias.
const previousSignedAverage = process.env.AS_SIMD_SIGNED_AVERAGE;
const previousFloorAverage = process.env.AS_SIMD_WIDENED_FLOOR_AVERAGE;
try {
  process.env.AS_SIMD_SIGNED_AVERAGE = "1";
  for (const [wide, narrowSigned, low, high, unsignedHigh, average] of [
    [m.i16x8, m.i8x16.narrow_i16x8_s, m.i16x8.extend_low_i8x16_s,
      m.i16x8.extend_high_i8x16_s, m.i16x8.extend_high_i8x16_u, b.AvgrUVecI8x16],
    [m.i32x4, m.i16x8.narrow_i32x4_s, m.i32x4.extend_low_i16x8_s,
      m.i32x4.extend_high_i16x8_s, m.i32x4.extend_high_i16x8_u, b.AvgrUVecI16x8],
  ]) {
    const half = (extend, { bias = 1, second = get(1), signedShift = true } = {}) =>
      (signedShift ? wide.shr_s : wide.shr_u)(
        bias ? wide.add(wide.add(extend(get(0)), extend(second)), wide.splat(m.i32.const(bias))) :
          wide.add(extend(get(0)), extend(second)),
        m.i32.const(1),
      );
    const expression = () => narrowSigned(half(low), half(high));
    const fused = b.getExpressionInfo(fusePackedArithmetic(m, expression()));
    assert.equal(fused.op, b.XorVec128);
    assert.equal(b.getExpressionInfo(fused.left).op, average);
    for (const invalid of [
      narrowSigned(half(low), half(high, { bias: 0 })),
      narrowSigned(half(low), half(high, { second: get(2) })),
      narrowSigned(half(low), half(high, { signedShift: false })),
      narrowSigned(half(low), half(unsignedHigh)),
      narrowSigned(half(low, { second: tee(1, tee(0, get(2))) }), half(high)),
    ])
      assert.equal(fusePackedArithmetic(m, invalid), invalid);
    process.env.AS_SIMD_SIGNED_AVERAGE = "0";
    const disabled = expression();
    assert.equal(fusePackedArithmetic(m, disabled), disabled);
    process.env.AS_SIMD_SIGNED_AVERAGE = "1";
    const floor = () => narrowSigned(half(low, { bias: 0 }), half(high, { bias: 0 }));
    process.env.AS_SIMD_WIDENED_FLOOR_AVERAGE = "0";
    const unselectedFloor = floor();
    assert.equal(fusePackedArithmetic(m, unselectedFloor), unselectedFloor);
    process.env.AS_SIMD_WIDENED_FLOOR_AVERAGE = "1";
    const fusedFloor = b.getExpressionInfo(fusePackedArithmetic(m, floor()));
    assert.equal(fusedFloor.op, b.XorVec128);
    assert.equal(b.getExpressionInfo(fusedFloor.left).op, average);
    const mismatch = narrowSigned(half(low, { bias: 0 }), half(high));
    assert.equal(fusePackedArithmetic(m, mismatch), mismatch);
  }
  const unsignedFloor = m.i8x16.narrow_i16x8_u(
    w.shr_u(w.add(w.extend_low_i8x16_u(get(0)), w.extend_low_i8x16_u(get(1))), m.i32.const(1)),
    w.shr_u(w.add(w.extend_high_i8x16_u(get(0)), w.extend_high_i8x16_u(get(1))), m.i32.const(1)),
  );
  assert.notEqual(fusePackedArithmetic(m, unsignedFloor), unsignedFloor);
} finally {
  if (previousSignedAverage === undefined) delete process.env.AS_SIMD_SIGNED_AVERAGE;
  else process.env.AS_SIMD_SIGNED_AVERAGE = previousSignedAverage;
  if (previousFloorAverage === undefined) delete process.env.AS_SIMD_WIDENED_FLOOR_AVERAGE;
  else process.env.AS_SIMD_WIDENED_FLOOR_AVERAGE = previousFloorAverage;
}
// Addition permits reversed high-half operands; subtraction requires the same order.
function saturated(op, highOp, reverse = false, signedHigh = false) {
  const high = signedHigh ? w.extend_high_i8x16_s : w.extend_high_i8x16_u;
  return m.i8x16.narrow_i16x8_u(
    op(w.extend_low_i8x16_u(get(0)), w.extend_low_i8x16_u(get(1))),
    highOp(high(get(reverse ? 1 : 0)), high(get(reverse ? 0 : 1))),
  );
}
for (const accepted of [saturated(w.add, w.add, true), saturated(w.sub, w.sub)])
  assert.notEqual(fusePackedArithmetic(m, accepted), accepted);
for (const rejected of [
  saturated(w.sub, w.sub, true),
  saturated(w.add, w.sub),
  saturated(w.add, w.add, false, true),
])
  assert.equal(fusePackedArithmetic(m, rejected), rejected);
// Only a full unsigned output lane can represent the largest residual.
const difference = (extend, x = 0, y = 1) => w.abs(w.sub(extend(get(x)), extend(get(y))));
const lowDiff = difference(w.extend_low_i8x16_s);
const highDiff = difference(w.extend_high_i8x16_s, 1, 0);
const residual = m.i8x16.narrow_i16x8_u(lowDiff, highDiff);
assert.notEqual(fusePackedArithmetic(m, residual), residual);
for (const rejected of [
  m.i8x16.narrow_i16x8_s(lowDiff, highDiff),
  m.i8x16.narrow_i16x8_u(lowDiff, difference(w.extend_high_i8x16_u)),
  m.i8x16.narrow_i16x8_u(lowDiff, difference(w.extend_high_i8x16_s, 0, 2)),
  m.i8x16.narrow_i16x8_u(lowDiff, lowDiff),
])
  assert.equal(fusePackedArithmetic(m, rejected), rejected);
const previousWeightedAverage = process.env.AS_SIMD_WEIGHTED_AVERAGE;
process.env.AS_SIMD_WEIGHTED_AVERAGE = "1";
try {
  const quarter = (extend, { weight = 3, bias = 2, major = get(0), minor = get(1), reordered = false } = {}) => {
    const weighted = w.mul(extend(major), w.splat(m.i32.const(weight)));
    const other = extend(minor);
    const sum = reordered ? w.add(other, weighted) : w.add(weighted, other);
    return w.shr_u(w.add(sum, w.splat(m.i32.const(bias))), m.i32.const(2));
  };
  const lo = options => quarter(w.extend_low_i8x16_u, options);
  const hi = options => quarter(w.extend_high_i8x16_u, options);
  for (const blend of [
    m.i8x16.narrow_i16x8_u(lo(), hi()),
    m.i8x16.narrow_i16x8_u(lo({ reordered: true }), hi({ reordered: true })),
  ]) assert.equal(b.getExpressionInfo(fusePackedArithmetic(m, blend)).op, b.AvgrUVecI8x16);
  for (const invalid of [
    m.i8x16.narrow_i16x8_u(lo(), hi({ bias: 1 })),
    m.i8x16.narrow_i16x8_u(lo(), hi({ weight: 2 })),
    m.i8x16.narrow_i16x8_u(lo(), hi({ major: get(1), minor: get(0) })),
    m.i8x16.narrow_i16x8_u(lo({ minor: tee(1, tee(0, get(2))) }), hi()),
    m.i8x16.narrow_i16x8_u(lo({ reordered: true, minor: tee(1, tee(0, get(2))) }), hi()),
  ]) assert.equal(fusePackedArithmetic(m, invalid), invalid);
} finally {
  if (previousWeightedAverage === undefined) delete process.env.AS_SIMD_WEIGHTED_AVERAGE;
  else process.env.AS_SIMD_WEIGHTED_AVERAGE = previousWeightedAverage;
}
{
  const lo = w.extend_low_i8x16_u;
  const hi = w.extend_high_i8x16_u;
  const bias = () => w.splat(m.i32.const(2));
  const half = (extend, values, bias, shift = 2) => {
    const [a, b, c, d] = values.map(extend);
    return w.shr_u(w.add(w.add(a, b), w.add(w.add(c, d), bias)), m.i32.const(shift));
  };
  const original = m.i8x16.narrow_i16x8_u(
    half(lo, [0, 1, 2, 3].map(get), tee(4, bias())),
    half(hi, [3, 2, 1, 0].map(get), get(4)),
  );
  const func = m.addFunction("box", b.createType(Array(4).fill(b.v128)), b.v128, [b.v128], original);
  assert.equal(fusePackedArithmetic(m, original), original);
  const fused = fusePackedArithmetic(m, original, func);
  assert.notEqual(fused, original);
  const sequence = b.getExpressionInfo(fused);
  assert.equal(sequence.id, b.BlockId);
  assert.equal(b.getExpressionInfo(b.getExpressionInfo(sequence.children[0]).value).index, 4);
  assert.equal(b.getExpressionInfo(sequence.children[1]).op, b.SubVecI8x16);

  for (const invalid of [
    m.i8x16.narrow_i16x8_u(half(lo, [0, 1, 2, 3].map(get), bias()), half(hi, [0, 1, 2, 2].map(get), bias())),
    m.i8x16.narrow_i16x8_u(half(lo, [0, 1, 2, 3].map(get), bias()), half(hi, [0, 1, 2, 3].map(get), bias(), 1)),
    m.i8x16.narrow_i16x8_u(half(lo, [get(0), tee(1, tee(0, get(2))), get(2), get(3)], bias()),
      half(hi, [0, 1, 2, 3].map(get), bias())),
    m.i8x16.narrow_i16x8_u(half(lo, [get(0), get(1), get(2), tee(3, tee(4, get(2)))], tee(4, bias())),
      half(hi, [0, 1, 2, 3].map(get), get(3))),
  ]) assert.equal(fusePackedArithmetic(m, invalid, func), invalid);
}
m.dispose();
console.log(
  "Rounded-average fusion preserved local writes, lane widths and shift semantics.",
);
await import("./word-average.test.mjs");
