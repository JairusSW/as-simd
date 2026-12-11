import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

const wideShifts = new Map([
  [b.ShrUVecI16x8, [16, false]],
  [b.ShrSVecI16x8, [16, false]],
  [b.ShrUVecI32x4, [32, false]],
  [b.ShrSVecI32x4, [32, false]],
  [b.ShrUVecI64x2, [64, false]],
  [b.ShrSVecI64x2, [64, false]],
  [b.ShlVecI16x8, [16, true]],
  [b.ShlVecI32x4, [32, true]],
  [b.ShlVecI64x2, [64, true]],
] as const);

/** A byte mask that erases precisely the cross-byte bits makes a wider
 * shift equivalent to one native byte shift, including signed right shifts. */
export function narrowByteShift(m: b.Module, expr: number): number {
  const and = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (and.op !== b.AndVec128) return expr;
  const shiftOnLeft = b.getExpressionId(and.left) === b.SIMDShiftId;
  const shiftExpr = shiftOnLeft ? and.left : and.right;
  if (b.getExpressionId(shiftExpr) !== b.SIMDShiftId) return expr;
  const shift = b.getExpressionInfo(shiftExpr) as b.SIMDShiftInfo;
  const kind = wideShifts.get(shift.op);
  if (!kind || b.getExpressionId(shift.shift) !== b.ConstId) return expr;
  const value = (b.getExpressionInfo(shift.shift) as b.ConstInfo).value;
  if (typeof value !== "number") return expr;
  const [width, left] = kind;
  const bits = value & (width - 1);
  if (!bits || bits >= 8) return expr;
  const retained = left ? (255 << bits) & 255 : 255 >>> bits;
  if (integerSplat(m, shiftOnLeft ? and.right : and.left, 8) !== retained) return expr;
  const count = m.i32.const(bits);
  return left ? m.i8x16.shl(shift.vec, count) : m.i8x16.shr_u(shift.vec, count);
}
