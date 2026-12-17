import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";

const signedMasks = [
  { width: 8, mask: b.BitmaskVecI8x16, lt: b.LtSVecI8x16, ge: b.GeSVecI8x16, gt: b.GtSVecI8x16, le: b.LeSVecI8x16 },
  { width: 16, mask: b.BitmaskVecI16x8, lt: b.LtSVecI16x8, ge: b.GeSVecI16x8, gt: b.GtSVecI16x8, le: b.LeSVecI16x8 },
  { width: 32, mask: b.BitmaskVecI32x4, lt: b.LtSVecI32x4, ge: b.GeSVecI32x4, gt: b.GtSVecI32x4, le: b.LeSVecI32x4 },
] as const;

const signedLanes = [...signedMasks,
  { width: 64, lt: b.LtSVecI64x2, ge: b.GeSVecI64x2, gt: b.GtSVecI64x2, le: b.LeSVecI64x2 },
] as const;

function signedLimit(m: b.Module, expr: number, width: 8 | 16 | 32 | 64): number | undefined {
  if (width !== 64) return integerSplat(m, expr, width);
  const info = b.getExpressionInfo(immutableConstantInput(m, expr));
  if (info.id === b.ConstId) {
    const bytes = (info as b.ConstInfo).value;
    if (!Array.isArray(bytes)) return;
    if (bytes.every(byte => byte === 0)) return 0;
    if (bytes.every(byte => byte === 255)) return -1;
  }
  const splat = info as b.UnaryInfo;
  if (splat.id === b.UnaryId && splat.op === b.SplatVecI64x2) {
    const scalar = b.getExpressionInfo(immutableConstantInput(m, splat.value)) as b.ConstInfo;
    if (scalar.id !== b.ConstId) return;
    const value = scalar.value as unknown;
    if (value === 0n || value === 0) return 0;
    if (value === -1n || value === -1) return -1;
  }
  return undefined;
}

function matchSignComparison<T extends typeof signedLanes[number]>(m: b.Module, cmp: b.BinaryInfo, lane: T) {
  const right = signedLimit(m, cmp.right, lane.width);
  const reverse = right === undefined;
  const limit = right ?? signedLimit(m, cmp.left, lane.width);
  const strict = reverse ? cmp.op === lane.gt || cmp.op === lane.le : cmp.op === lane.lt || cmp.op === lane.ge;
  if (limit !== (strict ? 0 : lane.width === 64 ? -1 : 2 ** lane.width - 1)) return;
  const input = reverse ? cmp.right : cmp.left;
  const negative = reverse ? cmp.op === lane.gt || cmp.op === lane.ge : cmp.op === lane.lt || cmp.op === lane.le;
  return { input, negative, width: lane.width as T["width"] };
}

export function signedComparisonInput(m: b.Module, cmp: b.BinaryInfo) {
  const lane = signedLanes.find(lane => [lane.lt, lane.ge, lane.gt, lane.le].some(op => op === cmp.op));
  return lane && matchSignComparison(m, cmp, lane);
}

export function signedSignInput(m: b.Module, mask: b.UnaryInfo) {
  const lane = signedMasks.find(lane => lane.mask === mask.op);
  if (mask.id !== b.UnaryId || !lane) return;
  const cmp = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (cmp.id !== b.BinaryId || ![lane.lt, lane.ge, lane.gt, lane.le].some(op => op === cmp.op)) return;
  return matchSignComparison(m, cmp, lane);
}

/** A sign test consumed only by bitmask already has the bits it needs. */
export function signedSignThreshold(m: b.Module, expr: number, words = true): number {
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (!words && mask.op === b.BitmaskVecI32x4) return expr;
  const sign = signedSignInput(m, mask);
  if (!sign) return expr;
  const bits = (sign.width === 8 ? m.i8x16 : sign.width === 16 ? m.i16x8 : m.i32x4).bitmask(sign.input);
  return sign.negative ? bits : m.i32.xor(bits, m.i32.const(2 ** (128 / sign.width) - 1));
}

/** Move an unsigned threshold onto the sign bit with saturating arithmetic.
 * Only the bitmask consumer can discard the other bits of each lane. */
export function signThreshold(m: b.Module, expr: number): number {
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  const width =
    mask.op === b.BitmaskVecI8x16 ? 8 : mask.op === b.BitmaskVecI16x8 ? 16 : 0;
  if (!width) return expr;
  const cmp = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (cmp.id !== b.BinaryId) return expr;
  const [ge, gt, lt, le] =
    width === 8
      ? [b.GeUVecI8x16, b.GtUVecI8x16, b.LtUVecI8x16, b.LeUVecI8x16]
      : [b.GeUVecI16x8, b.GtUVecI16x8, b.LtUVecI16x8, b.LeUVecI16x8];
  if (cmp.op !== ge && cmp.op !== gt && cmp.op !== lt && cmp.op !== le)
    return expr;
  const value = integerSplat(m, cmp.right, width);
  if (value === undefined) return expr;
  const cutoff = value + Number(cmp.op === gt || cmp.op === le);
  const sign = 1 << (width - 1);
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const splat = (n: number) => lane.splat(m.i32.const(n));
  let bits: number;
  if (cmp.op === ge || cmp.op === gt) {
    if (cutoff >= 2 * sign || !cutoff) return expr;
    bits =
      cutoff === sign
        ? cmp.left
        : cutoff < sign
          ? lane.add_saturate_u(cmp.left, splat(sign - cutoff))
          : lane.sub_saturate_u(cmp.left, splat(cutoff - sign));
  } else {
    if (!cutoff || cutoff > sign) return expr;
    bits = lane.sub_saturate_u(splat(sign + cutoff - 1), cmp.left);
  }
  return lane.bitmask(bits);
}

// Inside a grouped scan the reduced input can already represent four
// vectors. Recover the full-lane predicate from a sign-bit-only encoding
// while leaving the original per-vector hit path alone.
export function recoverSignThreshold(m: b.Module, mask: b.UnaryInfo): number {
  const width = mask.op === b.BitmaskVecI8x16 ? 8 : mask.op === b.BitmaskVecI16x8 ? 16 : 0;
  if (!width) return 0;
  const op = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (op.id !== b.BinaryId) return 0;
  const lane = width === 8 ? m.i8x16 : m.i16x8;
  const add = width === 8 ? b.AddSatUVecI8x16 : b.AddSatUVecI16x8;
  const sub = width === 8 ? b.SubSatUVecI8x16 : b.SubSatUVecI16x8;
  const sign = 1 << (width - 1);
  const splat = (k: number) => lane.splat(m.i32.const(k));
  if (op.op === add) {
    const right = integerSplat(m, op.right, width);
    const k = right ?? integerSplat(m, op.left, width);
    return k !== undefined && k < sign ? lane.ge_u(right === undefined ? op.right : op.left, splat(sign - k)) : 0;
  }
  if (op.op === sub) {
    const right = integerSplat(m, op.right, width);
    if (right !== undefined && right < sign) return lane.ge_u(op.left, splat(sign + right));
    const left = integerSplat(m, op.left, width);
    if (left !== undefined && left >= sign) return lane.le_u(op.right, splat(left - sign));
  }
  return 0;
}
