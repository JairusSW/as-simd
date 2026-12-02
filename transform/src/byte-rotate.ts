import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";

const shifts = new Map([
  [b.ShlVecI16x8, 16], [b.ShrUVecI16x8, -16],
  [b.ShlVecI32x4, 32], [b.ShrUVecI32x4, -32],
  [b.ShlVecI64x2, 64], [b.ShrUVecI64x2, -64],
]);

/** Combine complementary logical shifts into one byte permutation per lane. */
export function rotateBytes(m: b.Module, expr: number): number {
  const join = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (join.op !== b.OrVec128 && join.op !== b.XorVec128) return expr;
  const a = b.getExpressionInfo(join.left) as b.SIMDShiftInfo;
  const c = b.getExpressionInfo(join.right) as b.SIMDShiftInfo;
  if (a.id !== b.SIMDShiftId || c.id !== b.SIMDShiftId) return expr;
  const direction = shifts.get(a.op);
  if (!direction || shifts.get(c.op) !== -direction) return expr;
  const width = Math.abs(direction);
  const first = integerConstantValue(a.shift, 32), second = integerConstantValue(c.shift, 32);
  if (first === null || second === null) return expr;
  const left = Number((direction > 0 ? first : second) & BigInt(width - 1));
  const right = Number((direction > 0 ? second : first) & BigInt(width - 1));
  if (left + right !== width || left % 8) return expr;
  const value = b.getExpressionInfo(a.vec) as b.LocalGetInfo | b.LocalSetInfo;
  const reuse = b.getExpressionInfo(c.vec) as b.LocalGetInfo;
  if ((value.id !== b.LocalGetId && !(value.id === b.LocalSetId && (value as b.LocalSetInfo).isTee)) ||
      reuse.id !== b.LocalGetId || value.index !== reuse.index) return expr;
  const laneBytes = width / 8;
  const indices = Array.from({ length: 16 }, (_, i) =>
    (i & -laneBytes) + ((i - left / 8) & (laneBytes - 1)));
  // The first input can define the local that supplies the second input.
  return m.i8x16.shuffle(m.copyExpression(a.vec), m.copyExpression(c.vec), indices);
}
