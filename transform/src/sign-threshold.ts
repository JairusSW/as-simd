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
