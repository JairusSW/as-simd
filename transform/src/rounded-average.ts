import b from "assemblyscript/binaryen";

import { integerSplat } from "./integer-splat.js";

function local(expr: number): number {
  const info = b.getExpressionInfo(expr) as b.LocalSetInfo;
  if (info.id === b.LocalGetId || (info.id === b.LocalSetId && info.isTee))
    return info.index;
  return -1;
}

function readsOnly(expr: number): boolean {
  const n = b.getExpressionInfo(expr);
  switch (n.id) {
    case b.LocalGetId:
    case b.ConstId:
      return true;
    case b.LoadId:
    case b.SIMDLoadId:
      return readsOnly((n as b.LoadInfo).ptr);
    case b.UnaryId:
      return readsOnly((n as b.UnaryInfo).value);
    case b.BinaryId: {
      const { left, right } = n as b.BinaryInfo;
      return readsOnly(left) && readsOnly(right);
    }
    default:
      return false;
  }
}

// ceil((a+b)/2) = (a|b) - ((a^b) >> 1), without widening either lane.
export function fuseRoundedAverage(m: b.Module, expr: number): number {
  const sub = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (
    sub.op === b.NarrowUVecI16x8ToVecI8x16 ||
    sub.op === b.NarrowUVecI32x4ToVecI16x8
  ) {
    const bytes = sub.op === b.NarrowUVecI16x8ToVecI8x16;
    const low = widenedHalf(m, sub.left, bytes, false);
    if (!low) return expr;
    const high = widenedHalf(m, sub.right, bytes, true);
    return high
      ? averageRepeatedInputs(m, bytes, low[0], low[1], high[0], high[1], expr)
      : expr;
  }
  const bytes = sub.op === b.SubVecI8x16;
  if (!bytes && sub.op !== b.SubVecI16x8) return expr;
  const union = b.getExpressionInfo(sub.left) as b.BinaryInfo;
  const shift = b.getExpressionInfo(sub.right) as b.SIMDShiftInfo;
  if (
    union.id !== b.BinaryId ||
    union.op !== b.OrVec128 ||
    shift.id !== b.SIMDShiftId ||
    shift.op !== (bytes ? b.ShrUVecI8x16 : b.ShrUVecI16x8)
  )
    return expr;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  const diff = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (
    count.id !== b.ConstId ||
    count.value !== 1 ||
    diff.id !== b.BinaryId ||
    diff.op !== b.XorVec128
  )
    return expr;
  return averageRepeatedInputs(
    m,
    bytes,
    union.left,
    union.right,
    diff.left,
    diff.right,
    expr,
  );
}

function averageRepeatedInputs(
  m: b.Module,
  bytes: boolean,
  left: number,
  right: number,
  repeatedLeft: number,
  repeatedRight: number,
  original: number,
): number {
  if (
    b.getExpressionId(repeatedLeft) !== b.LocalGetId ||
    b.getExpressionId(repeatedRight) !== b.LocalGetId
  )
    return original;
  const a = local(left),
    c = local(right);
  const x = local(repeatedLeft),
    y = local(repeatedRight);
  if (
    a < 0 ||
    c < 0 ||
    a === c ||
    !((a === x && c === y) || (a === y && c === x))
  )
    return original;
  // A nested assignment in the second operand could change the first local
  // before the second use. Keep both original tees and their load order.
  const second = b.getExpressionInfo(right) as b.LocalSetInfo;
  if (second.id === b.LocalSetId && !readsOnly(second.value)) return original;
  return (bytes ? m.i8x16 : m.i16x8).avgr_u(left, right);
}

// Match (extend(a) + extend(b) + 1) >> 1 in one half of the vector.
// Its result fits the original unsigned lane, so narrowing cannot saturate.
function widenedHalf(
  m: b.Module,
  expr: number,
  bytes: boolean,
  high: boolean,
): [number, number] | undefined {
  const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
  if (
    shift.id !== b.SIMDShiftId ||
    shift.op !== (bytes ? b.ShrUVecI16x8 : b.ShrUVecI32x4)
  )
    return;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  if (count.id !== b.ConstId || count.value !== 1) return;
  const add = bytes ? b.AddVecI16x8 : b.AddVecI32x4;
  const biased = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (biased.id !== b.BinaryId || biased.op !== add) return;
  const width = bytes ? 16 : 32;
  let pair: number;
  if (integerSplat(m, biased.right, width) === 1) pair = biased.left;
  else if (integerSplat(m, biased.left, width) === 1) pair = biased.right;
  else return;
  const sum = b.getExpressionInfo(pair) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== add) return;
  const extend = bytes
    ? high
      ? b.ExtendHighUVecI8x16ToVecI16x8
      : b.ExtendLowUVecI8x16ToVecI16x8
    : high
      ? b.ExtendHighUVecI16x8ToVecI32x4
      : b.ExtendLowUVecI16x8ToVecI32x4;
  const a = b.getExpressionInfo(sum.left) as b.UnaryInfo;
  const c = b.getExpressionInfo(sum.right) as b.UnaryInfo;
  if (
    a.id === b.UnaryId &&
    c.id === b.UnaryId &&
    a.op === extend &&
    c.op === extend
  )
    return [a.value, c.value];
  return undefined;
}
