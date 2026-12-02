import b from "assemblyscript/binaryen";

import { packedPredicate } from "./packed-predicate.js";

function countedSigns(expr: number): number {
  const count = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (count.id !== b.UnaryId || count.op !== b.PopcntInt32) return 0;
  const mask = b.getExpressionInfo(count.value) as b.UnaryInfo;
  return mask.id === b.UnaryId && mask.op === b.BitmaskVecI16x8
    ? mask.value
    : 0;
}

/** Signed saturation preserves every sign bit. Concatenating two narrowed
 * vectors lets the GP side count sixteen lanes with a single popcount. */
export function fuseMaskCounts(m: b.Module, expr: number, func = 0): number {
  const sum = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (sum.op !== b.AddInt32) return expr;
  const right = countedSigns(sum.right);
  if (!right) return expr;
  let left = countedSigns(sum.left),
    accumulator = 0;
  if (!left) {
    const partial = b.getExpressionInfo(sum.left) as b.BinaryInfo;
    if (partial.id !== b.BinaryId || partial.op !== b.AddInt32) return expr;
    left = countedSigns(partial.right);
    if (!left) return expr;
    accumulator = partial.left;
  }
  const shared =
    process.env["AS_SIMD_PACK_PREDICATES"] !== "0" &&
    packedPredicate(m, func, left, right);
  const packed = shared || m.i8x16.narrow_i16x8_s(left, right);
  const count = m.i32.popcnt(m.i8x16.bitmask(packed));
  return accumulator ? m.i32.add(accumulator, count) : count;
}
