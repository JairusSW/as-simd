import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { preservesLocal } from "./packed-arithmetic.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

const byte = {
  bits: 8,
  wideBits: 16,
  shift: b.ShlVecI16x8,
  mul: b.MulVecI16x8,
  signed: [b.ExtendLowSVecI8x16ToVecI16x8, b.ExtendHighSVecI8x16ToVecI16x8],
  unsigned: [b.ExtendLowUVecI8x16ToVecI16x8, b.ExtendHighUVecI8x16ToVecI16x8],
  extMulSigned: [b.ExtMulLowSVecI16x8, b.ExtMulHighSVecI16x8],
  extMulUnsigned: [b.ExtMulLowUVecI16x8, b.ExtMulHighUVecI16x8],
} as const;
const halfword = {
  bits: 16,
  wideBits: 32,
  shift: b.ShlVecI32x4,
  mul: b.MulVecI32x4,
  signed: [b.ExtendLowSVecI16x8ToVecI32x4, b.ExtendHighSVecI16x8ToVecI32x4],
  unsigned: [b.ExtendLowUVecI16x8ToVecI32x4, b.ExtendHighUVecI16x8ToVecI32x4],
  extMulSigned: [b.ExtMulLowSVecI32x4, b.ExtMulHighSVecI32x4],
  extMulUnsigned: [b.ExtMulLowUVecI32x4, b.ExtMulHighUVecI32x4],
} as const;

type SavedGain = { index: number; gain: number; bits: number; assignment: number; first: boolean };

function stage(m: b.Module, expr: number, lane: typeof byte | typeof halfword,
  signed: boolean, half: 0 | 1, saved?: SavedGain): { input: number; gain: number; saved?: SavedGain } | undefined {
  const spread = signed ? lane.signed[half] : lane.unsigned[half];
  const wideningMul = signed ? lane.extMulSigned[half] : lane.extMulUnsigned[half];
  function source(expr: number) {
    const n = b.getExpressionInfo(expr) as b.UnaryInfo;
    return n.id === b.UnaryId && n.op === spread ? n.value : 0;
  }
  function factor(expr: number, bits: 8 | 16 | 32, first: boolean) {
    const n = b.getExpressionInfo(expr) as b.LocalSetInfo | b.LocalGetInfo;
    if (n.id === b.LocalGetId && saved?.index === n.index && saved.bits === bits) return { gain: saved.gain };
    const tee = half === 0 && n.id === b.LocalSetId && (n as b.LocalSetInfo).isTee ? n as b.LocalSetInfo : undefined;
    const value = integerSplat(m, tee?.value ?? expr, bits);
    if (value === undefined) return;
    const gain = signed && value >= 2 ** (bits - 1) ? value - 2 ** bits : value;
    return { gain, saved: tee && { index: tee.index, gain, bits, assignment: expr, first } };
  }
  const n = b.getExpressionInfo(expr);
  if (n.id === b.SIMDShiftId) {
    const shift = n as b.SIMDShiftInfo;
    const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
    if (shift.op !== lane.shift || count.id !== b.ConstId || count.type !== b.i32) return;
    const scale = Number(count.value) & (lane.wideBits - 1);
    const input = source(shift.vec);
    if (input && (scale === 1 || scale === 2)) return { input, gain: 1 << scale };
  }
  if (n.id !== b.BinaryId) return;
  const op = n as b.BinaryInfo;
  if (op.op !== lane.mul && op.op !== wideningMul) return;
  const narrow = op.op === wideningMul;
  const bits = narrow ? lane.bits : lane.wideBits;
  const right = factor(op.right, bits, false);
  const weight = right ?? factor(op.left, bits, true);
  if (!weight || ![-2, -1, 2, 3, 4].includes(weight.gain)) return;
  const input = right ? op.left : op.right;
  const value = narrow ? input : source(input);
  return value ? { input: value, ...weight } : undefined;
}

/** Fold power-of-two and triple gains into saturating arithmetic on the input lanes. */
export function fuseSaturatingGain(m: b.Module, func: number, expr: number): number {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  const signed = n.op === b.NarrowSVecI16x8ToVecI8x16 || n.op === b.NarrowSVecI32x4ToVecI16x8;
  const bytes = n.op === b.NarrowSVecI16x8ToVecI8x16 || n.op === b.NarrowUVecI16x8ToVecI8x16;
  if (!bytes && n.op !== b.NarrowSVecI32x4ToVecI16x8 && n.op !== b.NarrowUVecI32x4ToVecI16x8)
    return expr;
  const lane = bytes ? byte : halfword;
  const low = stage(m, n.left, lane, signed, 0);
  const high = low && stage(m, n.right, lane, signed, 1, low.saved);
  if (!low || !high || low.gain !== high.gain) return expr;
  const a = b.getExpressionInfo(low.input) as b.LocalGetInfo | b.LocalSetInfo;
  const c = b.getExpressionInfo(high.input) as b.LocalGetInfo;
  if (c.id !== b.LocalGetId || a.index !== c.index ||
      (a.id !== b.LocalGetId && (a.id !== b.LocalSetId || !(a as b.LocalSetInfo).isTee)))
    return expr;

  // Each intermediate moves towards the same saturation limit. For
  // negative gain, saturating negation first handles the signed minimum.
  const narrow = bytes ? m.i8x16 : m.i16x8;
  const add = signed ? narrow.add_saturate_s : narrow.add_saturate_u;
  const magnitude = Math.abs(low.gain);
  let result = low.input;
  let index = a.index;
  if (low.saved) {
    const { assignment, first, index: weight } = low.saved;
    if (index === weight || (first && a.id === b.LocalSetId && !preservesLocal((a as b.LocalSetInfo).value, weight)))
      return expr;
    // The coefficient's local may be live after the narrow. Preserve both
    // low operand evaluations, including a load that can trap.
    result = first
      ? m.block(null, [m.drop(assignment), result], b.v128)
      : m.block(null, [m.drop(result), m.drop(assignment), m.local.get(index, b.v128)], b.v128);
  }
  if (low.gain < 0) {
    result = narrow.sub_saturate_s(m.v128.const(Array(16).fill(0)), result);
    if (magnitude === 1) return result;
    index = raw._BinaryenFunctionAddVar(func, b.v128);
    result = m.local.tee(index, result, b.v128);
  }
  result = add(result, m.local.get(index, b.v128));
  if (magnitude === 3) return add(result, m.local.get(index, b.v128));
  if (magnitude === 4) {
    const temp = raw._BinaryenFunctionAddVar(func, b.v128);
    return add(m.local.tee(temp, result, b.v128), m.local.get(temp, b.v128));
  }
  return result;
}
