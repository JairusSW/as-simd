import binaryen from "binaryen";
import { ExpressionRewriter } from "./visitor.js";

const masks = new Set([
  binaryen.BitmaskVecI8x16,
  binaryen.BitmaskVecI16x8,
  binaryen.BitmaskVecI32x4,
  binaryen.BitmaskVecI64x2,
]);

/** Combine lane predicates before transferring their sign bits to a GP register. */
export class SimdMaskRewriter extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: binaryen.ExpressionRef): binaryen.ExpressionRef {
    if (binaryen.getExpressionId(expr) !== binaryen.BinaryId) return expr;
    const pair = binaryen.getExpressionInfo(expr) as binaryen.BinaryInfo;
    const vector = this.module.v128;
    const combine =
      pair.op === binaryen.OrInt32
        ? vector.or
        : pair.op === binaryen.AndInt32
          ? vector.and
          : pair.op === binaryen.XorInt32
            ? vector.xor
            : null;
    if (
      !combine ||
      binaryen.getExpressionId(pair.left) !== binaryen.UnaryId ||
      binaryen.getExpressionId(pair.right) !== binaryen.UnaryId
    )
      return expr;
    const left = binaryen.getExpressionInfo(pair.left) as binaryen.UnaryInfo;
    const right = binaryen.getExpressionInfo(pair.right) as binaryen.UnaryInfo;
    if (left.op !== right.op || !masks.has(left.op)) return expr;

    const value = combine(left.value, right.value);
    this.rewrites++;
    switch (left.op) {
      case binaryen.BitmaskVecI8x16:
        return this.module.i8x16.bitmask(value);
      case binaryen.BitmaskVecI16x8:
        return this.module.i16x8.bitmask(value);
      case binaryen.BitmaskVecI32x4:
        return this.module.i32x4.bitmask(value);
      default:
        return this.module.i64x2.bitmask(value);
    }
  }
}
