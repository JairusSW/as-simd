import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};
const minimum = -32768;
const all = 0xff;

function constantMask(m: b.Module, expr: number, test: (lane: number) => boolean): number | undefined {
  const n = b.getExpressionInfo(immutableConstantInput(m, expr));
  if (n.id === b.ConstId) {
    const bytes = (n as b.ConstInfo).value;
    if (Array.isArray(bytes) && bytes.length === 16) {
      let bits = 0;
      for (let lane = 0; lane < 8; lane++)
        if (test(bytes[lane * 2] | (bytes[lane * 2 + 1] << 8))) bits |= 1 << lane;
      return bits;
    }
  }
  const splat = integerSplat(m, expr, 16);
  return splat === undefined ? undefined : test(splat) ? all : 0;
}

// Bit i is set when lane i could equal -32768.
function minimumLanes(m: b.Module, expr: number, budget: { remaining: number }): number {
  if (--budget.remaining < 0) return all;
  const known = constantMask(m, expr, lane => lane === 0x8000);
  if (known !== undefined) return known;
  const n = b.getExpressionInfo(expr);
  if (n.id === b.LocalSetId) {
    const { isTee, value } = n as b.LocalSetInfo;
    return isTee ? minimumLanes(m, value, budget) : all;
  }
  if (n.id === b.UnaryId) {
    const { op } = n as b.UnaryInfo;
    if (op === b.ExtendLowSVecI8x16ToVecI16x8 || op === b.ExtendHighSVecI8x16ToVecI16x8 ||
        op === b.ExtendLowUVecI8x16ToVecI16x8 || op === b.ExtendHighUVecI8x16ToVecI16x8) return 0;
  }
  if (n.id === b.SIMDShiftId) {
    const { op, shift } = n as b.SIMDShiftInfo;
    const count = b.getExpressionInfo(shift) as b.ConstInfo;
    if ((op === b.ShrSVecI16x8 || op === b.ShrUVecI16x8) && count.id === b.ConstId &&
        typeof count.value === "number" && (count.value & 15) !== 0) return 0;
  }
  if (n.id !== b.BinaryId) return all;
  const { op, left, right } = n as b.BinaryInfo;
  if (op === b.MaxSVecI16x8) return minimumLanes(m, left, budget) & minimumLanes(m, right, budget);
  if (op === b.MinSVecI16x8) return minimumLanes(m, left, budget) | minimumLanes(m, right, budget);
  if (op === b.AndVec128 || op === b.OrVec128) {
    const couldPreserve = op === b.AndVec128 ? (lane: number) => (lane & 0x8000) !== 0 :
      (lane: number) => (lane & 0x7fff) === 0;
    return (constantMask(m, left, couldPreserve) ?? all) & (constantMask(m, right, couldPreserve) ?? all);
  }
  return all;
}

export function lowerNativeQ15(m: b.Module, func: number, expr: number, repair = true): number {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id !== b.BinaryId || n.op !== b.Q15MulrSatSVecI16x8) return expr;
  const { left, right } = n;
  if (constantMask(m, left, lane => lane === 0x8000) === all)
    return m.i16x8.sub_saturate_s(m.i16x8.splat(m.i32.const(0)), right);
  if (constantMask(m, right, lane => lane === 0x8000) === all)
    return m.i16x8.sub_saturate_s(m.i16x8.splat(m.i32.const(0)), left);
  if (!(m.getFeatures() & b.Features.RelaxedSIMD)) return expr;
  const possible = minimumLanes(m, left, { remaining: 16 }) & minimumLanes(m, right, { remaining: 16 });
  if (possible && !repair) return expr;
  const multiply = raw._BinaryenBinary(m.ptr, b.RelaxedQ15MulrSVecI16x8, left, right);
  if (!possible) return multiply;

  // Only MIN * MIN can produce MIN in the relaxed operation. The
  // strict minimum product is -32767. Add -1 on the overflow lanes,
  // wrapping MIN to MAX, while leaving an already saturated MAX alone.
  const slot = raw._BinaryenFunctionAddVar(func, b.v128);
  const result = m.local.tee(slot, multiply, b.v128);
  const overflow = m.i16x8.eq(m.local.get(slot, b.v128), m.i16x8.splat(m.i32.const(minimum)));
  return m.i16x8.add(result, overflow);
}
