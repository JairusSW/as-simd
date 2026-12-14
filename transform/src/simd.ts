import binaryen from "assemblyscript/binaryen";

const lanes = new Map<number, 16 | 8 | 4 | 2>([
  [binaryen.BitmaskVecI8x16, 16],
  [binaryen.BitmaskVecI16x8, 8],
  [binaryen.BitmaskVecI32x4, 4],
  [binaryen.BitmaskVecI64x2, 2],
]);

function selectedMask(expr: number, algebra: boolean): { op: number; value: number; selection?: number } | undefined {
  const pair = binaryen.getExpressionInfo(expr);
  if (algebra && pair.id === binaryen.UnaryId) {
    const mask = pair as binaryen.UnaryInfo;
    if (lanes.has(mask.op)) return { op: mask.op, value: mask.value };
  }
  if (pair.id !== binaryen.BinaryId || (pair as binaryen.BinaryInfo).op !== binaryen.AndInt32) return;
  const { left, right } = pair as binaryen.BinaryInfo;
  const operands = [binaryen.getExpressionInfo(left), binaryen.getExpressionInfo(right)];
  const literal = operands.find(item => item.id === binaryen.ConstId) as binaryen.ConstInfo | undefined;
  const mask = operands.find(item => item.id === binaryen.UnaryId) as binaryen.UnaryInfo | undefined;
  if (!literal || !mask || !lanes.has(mask.op)) return;
  return { op: mask.op, value: mask.value, selection: literal.value as number };
}

/** Combine selected sign bits in SIMD before one GP extraction. */
export function fuseSelectedMasks(m: binaryen.Module, expr: number, algebra = false): number {
  const pair = binaryen.getExpressionInfo(expr) as binaryen.BinaryInfo;
  const or = pair.op === binaryen.OrInt32;
  const xor = pair.op === binaryen.XorInt32;
  const and = pair.op === binaryen.AndInt32;
  if (pair.id !== binaryen.BinaryId || !(or || algebra && (xor || and))) return expr;
  const lo = selectedMask(pair.left, algebra), hi = selectedMask(pair.right, algebra);
  if (!lo || !hi || lo.op !== hi.op || (lo.selection === undefined && hi.selection === undefined)) return expr;
  const width = lanes.get(lo.op)!;
  const full = (1 << width) - 1;
  const a = (lo.selection ?? full) & full, b = (hi.selection ?? full) & full;
  if (!a || !b) return expr;
  const shapes = { 16: m.i8x16, 8: m.i16x8, 4: m.i32x4, 2: m.i64x2 };
  const mask = (value: number, keep: number) => {
    const result = shapes[width].bitmask(value);
    return keep === full ? result : m.i32.and(result, m.i32.const(keep));
  };
  const shared = a & b;
  if (and) return shared ? mask(m.v128.and(lo.value, hi.value), shared) : expr;
  if (algebra && a === b) return mask(xor ? m.v128.xor(lo.value, hi.value) : m.v128.or(lo.value, hi.value), a);
  if (shared) return expr;
  const bytesPerLane = 16 / width;
  const selector = m.v128.const(Array.from({ length: 16 }, (_, i) =>
    a & (1 << Math.floor(i / bytesPerLane)) ? 255 : 0));
  // bitselect evaluates both vectors in their original order.
  return mask(m.v128.bitselect(lo.value, hi.value, selector), a | b);
}

/** Combine lane predicates before transferring their sign bits to a GP register. */
export class SimdMaskRewriter {
  constructor(private readonly module: binaryen.Module) {}

  rewrites = 0;

  rewrite(expr: binaryen.ExpressionRef): binaryen.ExpressionRef {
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
    if (left.op !== right.op || !lanes.has(left.op)) return expr;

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
