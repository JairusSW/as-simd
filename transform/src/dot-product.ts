import b from "assemblyscript/binaryen";

type Interval = readonly [number, number];

function signedLaneRange(expr: number): Interval {
  const node = b.getExpressionInfo(expr);
  if (node.id === b.LocalSetId && (node as b.LocalSetInfo).isTee)
    return signedLaneRange((node as b.LocalSetInfo).value);
  if (node.id === b.UnaryId || node.id === b.SIMDLoadId) {
    switch ((node as b.UnaryInfo | b.SIMDLoadInfo).op) {
      case b.ExtendLowSVecI8x16ToVecI16x8:
      case b.ExtendHighSVecI8x16ToVecI16x8:
      case b.Load8x8SVec128:
        return [-128, 127];
      case b.ExtendLowUVecI8x16ToVecI16x8:
      case b.ExtendHighUVecI8x16ToVecI16x8:
      case b.Load8x8UVec128:
        return [0, 255];
      case b.SplatVecI16x8: {
        const scalar = b.getExpressionInfo(
          (node as b.UnaryInfo).value,
        ) as b.ConstInfo;
        if (scalar.id === b.ConstId && typeof scalar.value === "number") {
          const lane = (scalar.value << 16) >> 16;
          return [lane, lane];
        }
      }
    }
  }
  return [-32768, 32767];
}

// Dot products widen before multiplication. Prove that each narrow product
// survives the original signed or unsigned extension with the same value.
export function fusePairwiseProduct(
  module: b.Module,
  reduction: b.UnaryInfo,
  expr: number,
): number {
  const signed = reduction.op === b.ExtAddPairwiseSVecI16x8ToI32x4;
  if (!signed && reduction.op !== b.ExtAddPairwiseUVecI16x8ToI32x4) return expr;
  const mul = b.getExpressionInfo(reduction.value) as b.BinaryInfo;
  if (mul.id !== b.BinaryId || mul.op !== b.MulVecI16x8) return expr;
  const [leftMin, leftMax] = signedLaneRange(mul.left);
  const [rightMin, rightMax] = signedLaneRange(mul.right);
  const products = [
    leftMin * rightMin,
    leftMin * rightMax,
    leftMax * rightMin,
    leftMax * rightMax,
  ];
  if (
    Math.min(...products) < (signed ? -32768 : 0) ||
    Math.max(...products) > (signed ? 32767 : 65535)
  )
    return expr;
  return module.i32x4.dot_i16x8_s(mul.left, mul.right);
}
