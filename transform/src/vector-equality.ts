import b from "assemblyscript/binaryen";

const maskWidths = new Map([
  [b.BitmaskVecI8x16, 8],
  [b.BitmaskVecI16x8, 16],
  [b.BitmaskVecI32x4, 32],
  [b.BitmaskVecI64x2, 64],
]);
const equalityWidths = new Map([
  [b.EqVecI8x16, 8],
  [b.EqVecI16x8, 16],
  [b.EqVecI32x4, 32],
  [b.EqVecI64x2, 64],
]);

// If each comparison lane contributes at least one sign bit, an all-ones
// mask tests equality of every bit. Preserve left-to-right operand evaluation.
export function wholeVectorEquality(m: b.Module, expr: number): number {
  const test = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (test.op !== b.EqInt32 && test.op !== b.NeInt32) return expr;
  const immediate =
    b.getExpressionId(test.right) === b.ConstId ? test.right : test.left;
  const full = b.getExpressionInfo(immediate) as b.ConstInfo;
  if (full.id !== b.ConstId) return expr;
  const mask = b.getExpressionInfo(
    immediate === test.right ? test.left : test.right,
  ) as b.UnaryInfo;
  if (mask.id !== b.UnaryId) return expr;
  const bits = maskWidths.get(mask.op);
  if (!bits || full.value !== (1 << (128 / bits)) - 1) return expr;
  const compare = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (compare.id !== b.BinaryId || (equalityWidths.get(compare.op) ?? 0) < bits)
    return expr;
  const different = m.v128.any_true(m.v128.xor(compare.left, compare.right));
  return test.op === b.EqInt32 ? m.i32.eqz(different) : different;
}
