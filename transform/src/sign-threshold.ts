import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

/** Move an unsigned threshold onto the sign bit with saturating arithmetic.
 * Only the bitmask consumer can discard the other bits of each lane. */
export function signThreshold(m: b.Module, expr: number): number {
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  const width =
    mask.op === b.BitmaskVecI8x16 ? 8 : mask.op === b.BitmaskVecI16x8 ? 16 : 0;
  if (!width) return expr;
  const cmp = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (cmp.id !== b.BinaryId) return expr;
  const [ge, gt, lt, le] =
    width === 8
      ? [b.GeUVecI8x16, b.GtUVecI8x16, b.LtUVecI8x16, b.LeUVecI8x16]
      : [b.GeUVecI16x8, b.GtUVecI16x8, b.LtUVecI16x8, b.LeUVecI16x8];
  if (cmp.op !== ge && cmp.op !== gt && cmp.op !== lt && cmp.op !== le)
    return expr;
  const value = integerSplat(m, cmp.right, width);
  if (value === undefined) return expr;
  const cutoff = value + Number(cmp.op === gt || cmp.op === le);
  const sign = 1 << (width - 1);
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const splat = (n: number) => lane.splat(m.i32.const(n));
  let bits: number;
  if (cmp.op === ge || cmp.op === gt) {
    if (cutoff >= 2 * sign || !cutoff) return expr;
    bits =
      cutoff === sign
        ? cmp.left
        : cutoff < sign
          ? lane.add_saturate_u(cmp.left, splat(sign - cutoff))
          : lane.sub_saturate_u(cmp.left, splat(cutoff - sign));
  } else {
    if (!cutoff || cutoff > sign) return expr;
    bits = lane.sub_saturate_u(splat(sign + cutoff - 1), cmp.left);
  }
  return lane.bitmask(bits);
}

// Inside a grouped scan the reduced input can already represent four
// vectors. Recover the full-lane predicate from a sign-bit-only encoding
// while leaving the original per-vector hit path alone.
export function recoverSignThreshold(m: b.Module, mask: b.UnaryInfo): number {
  const width = mask.op === b.BitmaskVecI8x16 ? 8 : mask.op === b.BitmaskVecI16x8 ? 16 : 0;
  if (!width) return 0;
  const op = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (op.id !== b.BinaryId) return 0;
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const add = width === 8 ? b.AddSatUVecI8x16 : b.AddSatUVecI16x8;
  const sub = width === 8 ? b.SubSatUVecI8x16 : b.SubSatUVecI16x8;
  const sign = 1 << (width - 1);
  const splat = (k: number) => lane.splat(m.i32.const(k));
  if (op.op === add) {
    const right = integerSplat(m, op.right, width);
    const k = right ?? integerSplat(m, op.left, width);
    return k !== undefined && k < sign ? lane.ge_u(right === undefined ? op.right : op.left, splat(sign - k)) : 0;
  }
  if (op.op === sub) {
    const right = integerSplat(m, op.right, width);
    if (right !== undefined && right < sign) return lane.ge_u(op.left, splat(sign + right));
    const left = integerSplat(m, op.left, width);
    if (left !== undefined && left >= sign) return lane.le_u(op.right, splat(left - sign));
  }
  return 0;
}
