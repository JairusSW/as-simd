import b from "assemblyscript/binaryen";

/** A sign-mask zero test observes only one bit per byte. Keep its load
 * and Boolean reduction in GP registers when no vector consumer needs it. */
export function scalarizeSignTest(module: b.Module, expr: number): number {
  const test = b.getExpressionInfo(expr) as b.BinaryInfo;
  let mask: number;
  let inverted = false;
  if (test.id === b.UnaryId && test.op === b.EqZInt32) {
    mask = (test as unknown as b.UnaryInfo).value;
  } else if (
    test.id === b.BinaryId &&
    (test.op === b.EqInt32 || test.op === b.NeInt32)
  ) {
    const zero = b.getExpressionInfo(test.right) as b.ConstInfo;
    if (zero.id !== b.ConstId || zero.value !== 0) return expr;
    mask = test.left;
    inverted = test.op === b.NeInt32;
  } else return expr;
  const signs = b.getExpressionInfo(mask) as b.UnaryInfo;
  if (signs.id !== b.UnaryId || signs.op !== b.BitmaskVecI8x16) return expr;
  const load = b.getExpressionInfo(signs.value) as b.LoadInfo;
  if (
    load.id !== b.LoadId ||
    load.bytes !== 16 ||
    load.type !== b.v128 ||
    load.isAtomic ||
    load.offset < 0 ||
    load.offset > 0xfffffff7
  )
    return expr;
  const address = b.getExpressionId(load.ptr);
  if (address !== b.LocalGetId && address !== b.ConstId) return expr;
  if (
    module.getFeatures() & b.Features.MultiMemory ||
    module.getMemoryInfo().shared
  )
    return expr;
  const align = Math.min(load.align, 8);
  const low = module.i64.load(load.offset, align, load.ptr);
  const high = module.i64.load(
    load.offset + 8,
    align,
    module.copyExpression(load.ptr),
  );
  const bits = module.i64.and(
    module.i64.or(low, high),
    module.i64.const(BigInt.asIntN(64, 0x8080808080808080n)),
  );
  return inverted
    ? module.i64.ne(bits, module.i64.const(0))
    : module.i64.eqz(bits);
}
