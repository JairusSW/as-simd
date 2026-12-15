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

/** Bits in a 64-bit half observed by a full comparison mask. */
export function equalityLaneBits(lanes: number, gather: number): bigint {
  if (lanes >= gather) return -1n;
  const lastLane = ((1n << BigInt(lanes)) - 1n) << BigInt(gather - lanes);
  return lastLane * (0xffffffffffffffffn / ((1n << BigInt(gather)) - 1n));
}

// Read the comparison lane containing each gathered sign bit. Preserve
// left-to-right evaluation of the two comparison operands.
export function wholeVectorEquality(m: b.Module, expr: number,
  includeSampled = process.env["AS_SIMD_CROSS_WIDTH_EQUALITY"] === "1", includeWhole = true,
): number {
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
  const lanes = compare.id === b.BinaryId ? equalityWidths.get(compare.op) : undefined;
  if (!lanes || !(lanes < bits ? includeSampled : includeWhole)) return expr;
  const xor = m.v128.xor(compare.left, compare.right);
  const sampled = lanes < bits ? equalityLaneBits(lanes, bits) : -1n;
  const inspected = sampled === -1n ? xor : m.v128.and(xor, m.v128.const(
    Array.from({ length: 16 }, (_, byte) => Number((sampled >> BigInt((byte & 7) * 8)) & 255n)),
  ));
  const different = m.v128.any_true(inspected);
  return test.op === b.EqInt32 ? m.i32.eqz(different) : different;
}
