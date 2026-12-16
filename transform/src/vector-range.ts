import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

const widths = [
  { bits: 8, eq: b.EqVecI8x16, ne: b.NeVecI8x16, signed: [b.LtSVecI8x16, b.LeSVecI8x16, b.GtSVecI8x16, b.GeSVecI8x16],
    unsigned: [b.LtUVecI8x16, b.LeUVecI8x16, b.GtUVecI8x16, b.GeUVecI8x16] },
  { bits: 16, eq: b.EqVecI16x8, ne: b.NeVecI16x8, signed: [b.LtSVecI16x8, b.LeSVecI16x8, b.GtSVecI16x8, b.GeSVecI16x8],
    unsigned: [b.LtUVecI16x8, b.LeUVecI16x8, b.GtUVecI16x8, b.GeUVecI16x8] },
  { bits: 32, eq: b.EqVecI32x4, ne: b.NeVecI32x4, signed: [b.LtSVecI32x4, b.LeSVecI32x4, b.GtSVecI32x4, b.GeSVecI32x4],
    unsigned: [b.LtUVecI32x4, b.LeUVecI32x4, b.GtUVecI32x4, b.GeUVecI32x4] },
] satisfies { bits: 8 | 16 | 32; eq: number; ne: number; signed: number[]; unsigned: number[] }[];

/** A lane whose selected upper bits are all clear or all set occupies one
 * end of the unsigned range. Compare it directly against that boundary. */
export function foldHighLaneMask(m: b.Module, expr: number, mode: "compare" | "shift", halfwordsOnly = false): number {
  const compare = b.getExpressionInfo(expr) as b.BinaryInfo;
  const width = widths.find(({ eq, ne }) => eq === compare.op || ne === compare.op);
  if (!width || halfwordsOnly && width.bits !== 16) return expr;
  const { bits } = width;
  const left = integerSplat(m, compare.left, bits);
  const expected = left ?? integerSplat(m, compare.right, bits);
  if (expected === undefined) return expr;
  const masked = b.getExpressionInfo(left === undefined ? compare.left : compare.right) as b.BinaryInfo;
  if (masked.id !== b.BinaryId || masked.op !== b.AndVec128) return expr;
  const constant = integerSplat(m, masked.right, bits);
  const mask = constant ?? integerSplat(m, masked.left, bits);
  if (mask === undefined || expected !== 0 && expected !== mask) return expr;
  const threshold = 2 ** bits - mask;
  if (threshold <= 1 || (threshold & (threshold - 1)) !== 0 || mask === 0) return expr;

  const lanes = bits === 8 ? m.i8x16 : bits === 16 ? m.i16x8 : m.i32x4;
  const input = constant === undefined ? masked.right : masked.left;
  const equal = compare.op === width.eq;
  if (mode === "shift" && expected === 0) {
    const high = lanes.shr_u(input, m.i32.const(Math.log2(threshold)));
    const zero = lanes.splat(m.i32.const(0));
    return equal ? lanes.eq(high, zero) : lanes.ne(high, zero);
  }
  const lower = equal === (expected === 0);
  const bound = lanes.splat(m.i32.const(expected === 0 ? threshold : mask));
  return lower ? lanes.lt_u(input, bound) : lanes.ge_u(input, bound);
}

function bound(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number) {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const { left, right, op } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const width = widths.find(w => (allowSigned && w.signed.includes(op)) ||
    (unsignedMinWidth > 0 && w.bits >= unsignedMinWidth && w.unsigned.includes(op)));
  if (!width) return;
  const unsigned = width.unsigned.includes(op);
  let kind = (unsigned ? width.unsigned : width.signed).indexOf(op);
  const reversed = integerSplat(m, left, width.bits) !== undefined;
  const variable = reversed ? right : left;
  const literal = reversed ? left : right;
  if (reversed) kind ^= 2;
  const local = b.getExpressionInfo(variable) as b.LocalGetInfo | b.LocalSetInfo;
  if (b.getExpressionType(variable) !== b.v128 || (local.id !== b.LocalGetId &&
      (local.id !== b.LocalSetId || !(local as b.LocalSetInfo).isTee))) return;
  const raw = integerSplat(m, literal, width.bits);
  if (raw === undefined) return;
  const sign = 2 ** (width.bits - 1);
  const value = unsigned || raw < sign ? raw : raw - 2 * sign;
  const lower = kind >= 2;
  const inclusive = (kind & 1) !== 0;
  return {
    bits: width.bits,
    unsigned,
    index: local.index,
    variable,
    readsLocal: local.id === b.LocalGetId,
    lower,
    value: inclusive ? value : value + (lower ? 1 : -1),
  };
}

export function fuseVectorRange(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const outside = op === b.OrVec128;
  if (op !== b.AndVec128 && !outside) return expr;
  const a = bound(m, left, allowSigned, unsignedMinWidth);
  const c = bound(m, right, allowSigned, unsignedMinWidth);
  if (!a || !c || a.bits !== c.bits || a.unsigned !== c.unsigned ||
      a.index !== c.index || a.lower === c.lower || !c.readsLocal) return expr;
  const lowerBound = a.lower ? a.value : c.value;
  const upperBound = a.lower ? c.value : a.value;
  // An OR of half-lines accepts the complement of the gap between them.
  const lower = outside ? upperBound + 1 : lowerBound;
  const upper = outside ? lowerBound - 1 : upperBound;
  const sign = 2 ** (a.bits - 1);
  const length = upper - lower + 1;
  const min = a.unsigned ? 0 : -sign;
  if (lower < min || upper >= min + 2 * sign || length <= 0 || length >= 2 * sign) return expr;
  const lanes = a.bits === 8 ? m.i8x16 : a.bits === 16 ? m.i16x8 : m.i32x4;
  const constant = (value: number) => {
    const bytes = Array.from({ length: 16 }, (_, i) => (value >>> (8 * (i % (a.bits / 8)))) & 255);
    return m.v128.const(bytes);
  };
  // Wrap the inclusive interval to start at the minimum signed lane.
  // One comparison then checks both source bounds.
  const biased = lower === -sign ? a.variable : lanes.add(a.variable, constant(-sign - lower));
  const limit = constant(length - sign);
  return outside ? lanes.ge_s(biased, limit) : lanes.lt_s(biased, limit);
}
