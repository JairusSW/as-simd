import { simdTarget } from "./target.js";
import { fusePairwiseProduct } from "./dot-product.js";
import b from "assemblyscript/binaryen";

const extremum = new Map<number, number>();
for (const [less, greater, min, max] of [
  [
    [b.LtUVecI8x16, b.LeUVecI8x16],
    [b.GtUVecI8x16, b.GeUVecI8x16, b.SubSatUVecI8x16],
    b.MinUVecI8x16,
    b.MaxUVecI8x16,
  ],
  [
    [b.LtSVecI8x16, b.LeSVecI8x16],
    [b.GtSVecI8x16, b.GeSVecI8x16],
    b.MinSVecI8x16,
    b.MaxSVecI8x16,
  ],
  [
    [b.LtUVecI16x8, b.LeUVecI16x8],
    [b.GtUVecI16x8, b.GeUVecI16x8, b.SubSatUVecI16x8],
    b.MinUVecI16x8,
    b.MaxUVecI16x8,
  ],
  [
    [b.LtSVecI16x8, b.LeSVecI16x8],
    [b.GtSVecI16x8, b.GeSVecI16x8],
    b.MinSVecI16x8,
    b.MaxSVecI16x8,
  ],
  [
    [b.LtUVecI32x4, b.LeUVecI32x4],
    [b.GtUVecI32x4, b.GeUVecI32x4],
    b.MinUVecI32x4,
    b.MaxUVecI32x4,
  ],
  [
    [b.LtSVecI32x4, b.LeSVecI32x4],
    [b.GtSVecI32x4, b.GeSVecI32x4],
    b.MinSVecI32x4,
    b.MaxSVecI32x4,
  ],
] as const) {
  for (const op of less) extremum.set(op, min);
  for (const op of greater) extremum.set(op, max);
}
const raw = b as unknown as {
  _BinaryenBinary(
    module: number,
    op: number,
    left: number,
    right: number,
  ): number;
};

function sameThreshold(a: number, c: number): boolean {
  const x = b.getExpressionInfo(a),
    y = b.getExpressionInfo(c);
  if (x.id !== y.id) return false;
  if (x.id === b.GlobalGetId)
    return (x as b.GlobalGetInfo).name === (y as b.GlobalGetInfo).name;
  if (x.id === b.LocalGetId)
    return (x as b.LocalGetInfo).index === (y as b.LocalGetInfo).index;
  if (x.id !== b.ConstId) return false;
  const left = (x as b.ConstInfo).value,
    right = (y as b.ConstInfo).value;
  return (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.every((v, i) => v === right[i])
  );
}

export class VectorReductionRewriter {
  private readonly fuseDots = simdTarget() === "x64";

  constructor(private readonly module: b.Module) {}

  rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.UnaryId) return expr;
    const test = b.getExpressionInfo(expr) as b.UnaryInfo;
    if (test.op !== b.AnyTrueVec128)
      return this.fuseDots ? fusePairwiseProduct(this.module, test, expr) : expr;
    const root = b.getExpressionInfo(test.value) as b.BinaryInfo;
    if (root.id !== b.BinaryId || root.op !== b.OrVec128) return expr;
    let predicate: b.BinaryInfo | undefined;
    const combine = (op: number, a: number, c: number) =>
      raw._BinaryenBinary(this.module.ptr, op, a, c);
    const reduce = (x: number): number => {
      const pair = b.getExpressionInfo(x) as b.BinaryInfo;
      if (pair.id !== b.BinaryId) return 0;
      if (pair.op === b.OrVec128) {
        const left = reduce(pair.left);
        if (!left) return 0;
        const right = reduce(pair.right);
        return right ? combine(extremum.get(predicate!.op)!, left, right) : 0;
      }
      // Reading locals cannot change the threshold between its original uses.
      if (
        !extremum.has(pair.op) ||
        b.getExpressionId(pair.left) !== b.LocalGetId
      )
        return 0;
      if (
        predicate &&
        (pair.op !== predicate.op ||
          !sameThreshold(pair.right, predicate.right))
      )
        return 0;
      predicate = pair;
      return pair.left;
    };
    const value = reduce(test.value);
    return value && predicate
      ? this.module.v128.any_true(combine(predicate.op, value, predicate.right))
      : expr;
  }
}
