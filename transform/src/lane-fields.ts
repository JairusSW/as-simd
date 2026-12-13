import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { LocalReadCounts } from "./mixed-lanes.js";

const lanes = [
  { width: 8, left: b.ShlVecI8x16, right: b.ShrUVecI8x16 },
  { width: 16, left: b.ShlVecI16x8, right: b.ShrUVecI16x8 },
  { width: 32, left: b.ShlVecI32x4, right: b.ShrUVecI32x4 },
] as const;

function shifted(expr: number) {
  return b.getExpressionId(expr) === b.SIMDShiftId ? b.getExpressionInfo(expr) as b.SIMDShiftInfo : undefined;
}

function count(expr: number, width: number) {
  if (b.getExpressionId(expr) !== b.ConstId) return -1;
  const { value } = b.getExpressionInfo(expr) as b.ConstInfo;
  return typeof value === "number" ? value & (width - 1) : -1;
}

function andMask(m: b.Module, expr: number, width: 8 | 16 | 32) {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.op !== b.AndVec128) return;
  const right = integerSplat(m, n.right, width);
  if (right !== undefined) return { value: n.left, mask: BigInt(right) };
  const left = integerSplat(m, n.left, width);
  if (left !== undefined) return { value: n.right, mask: BigInt(left) };
  return undefined;
}

/** Combine two bit fields extracted from the same shifted and masked lane. */
export function fuseLaneFields(m: b.Module, func: number, expr: number): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (op !== b.OrVec128) return expr;
  const low = shifted(left), high = shifted(right);
  if (!low || !high) return expr;
  const kind = lanes.find(k => k.left === low.op && k.right === high.op);
  if (!kind) return expr;
  const { width } = kind;
  const payload = andMask(m, low.vec, width);
  if (!payload) return expr;
  const saved = b.getExpressionInfo(payload.value) as b.LocalSetInfo;
  const read = b.getExpressionInfo(high.vec) as b.LocalGetInfo;
  if (saved.id !== b.LocalSetId || !saved.isTee || read.id !== b.LocalGetId || saved.index !== read.index) return expr;
  const common = andMask(m, saved.value, width);
  const input = common && shifted(common.value);
  if (!input || input.op !== kind.right) return expr;
  const unpack = count(input.shift, width);
  const down = count(high.shift, width), up = count(low.shift, width);
  if (unpack <= 0 || down <= 0 || up <= 0 || unpack + down >= width) return expr;
  const bits = (1n << BigInt(width)) - 1n;
  // Project each field's mask into its final bit positions. The first
  // projection also accounts for the bits shifted out before the split.
  const shiftedMask = common.mask & (bits >> BigInt(unpack));
  const aMask = (shiftedMask & payload.mask) << BigInt(up) & bits;
  const bMask = shiftedMask >> BigInt(down);
  if (!aMask || !bMask || (aMask & bMask)) return expr;
  const reads = new LocalReadCounts(m);
  reads.scan(func);
  // The shared value is overwritten or dead after the second extraction.
  if (!reads.complete || reads.counts.get(saved.index) !== 1) return expr;

  const original = b.getExpressionInfo(input.vec) as b.LocalGetInfo | b.LocalSetInfo;
  let first = input.vec, index: number;
  if (original.id === b.LocalGetId || original.id === b.LocalSetId && (original as b.LocalSetInfo).isTee)
    index = original.index;
  else {
    const raw = b as unknown as { _BinaryenFunctionAddVar(fn: number, type: number): number };
    index = raw._BinaryenFunctionAddVar(func, b.v128);
    first = m.local.tee(index, first, b.v128);
  }
  const lane = width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : m.i32x4;
  function field(value: number, distance: number, mask: bigint) {
    const shift = BigInt(Math.abs(distance));
    const valid = distance >= 0 ? bits << shift & bits : bits >> shift;
    const moved = distance > 0 ? lane.shl(value, m.i32.const(distance)) :
      distance < 0 ? lane.shr_u(value, m.i32.const(-distance)) : value;
    return mask === valid ? moved : m.v128.and(moved, lane.splat(m.i32.const(Number(mask))));
  }
  return m.v128.or(field(first, up - unpack, aMask), field(m.local.get(index, b.v128), -unpack - down, bMask));
}
