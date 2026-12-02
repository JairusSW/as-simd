import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

/** For indices 0..15 all relaxed swizzle implementations select exactly the
 * same byte as a strict swizzle. Keep the original operands and their order. */
export function boundedSwizzle(m: b.Module, expr: number): number {
  const swizzle = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (swizzle.op !== b.SwizzleVecI8x16) return expr;
  const indices = b.getExpressionInfo(swizzle.right);
  let bounded = false;
  if (
    indices.id === b.BinaryId &&
    process.env["AS_SIMD_BOUNDED_SWIZZLES"] !== "shift"
  ) {
    const mask = indices as b.BinaryInfo;
    bounded =
      mask.op === b.AndVec128 &&
      [mask.right, mask.left].some((x) => (integerSplat(m, x, 8) ?? 255) < 16);
  } else if (indices.id === b.SIMDShiftId) {
    const shift = indices as b.SIMDShiftInfo;
    const amount = b.getExpressionInfo(shift.shift) as b.ConstInfo;
    bounded =
      shift.op === b.ShrUVecI8x16 &&
      amount.id === b.ConstId &&
      typeof amount.value === "number" &&
      (amount.value & 7) >= 4;
  }
  if (!bounded) return expr;
  const raw = b as unknown as {
    _BinaryenBinary(
      module: number,
      op: number,
      left: number,
      right: number,
    ): number;
  };
  return raw._BinaryenBinary(
    m.ptr,
    b.RelaxedSwizzleVecI8x16,
    swizzle.left,
    swizzle.right,
  );
}
