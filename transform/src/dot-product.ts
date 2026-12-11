import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { simdTarget } from "./target.js";

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  _BinaryenSIMDTernary(module: number, op: number, a: number, b: number, c: number): number;
};

export function relaxedByteDotAdd(m: b.Module, input: number, weights: number, accumulator: number): number {
  return raw._BinaryenSIMDTernary(m.ptr, b.RelaxedDotI8x16I7x16AddSToVecI32x4, input, weights, accumulator);
}

export function signedByteBias(m: b.Module, input: number): number {
  return m.v128.xor(input, m.v128.const(new Array<number>(16).fill(128)));
}

function byteDotTarget(): boolean {
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  return target === "arm64" || (target === "x64" && (engine === "v8" || engine === "jsc"));
}

export function byteDotsEnabled(m: b.Module): boolean {
  return !!(m.getFeatures() & b.Features.RelaxedSIMD) &&
    (process.env["AS_SIMD_BYTE_DOT"] ?? (byteDotTarget() ? "1" : "0")) === "1";
}

export function adlerByteDotSchedule(m: b.Module): "weights" | "both" | undefined {
  if (!(m.getFeatures() & b.Features.RelaxedSIMD)) return;
  const preset = byteDotTarget()
    ? (process.env["AS_SIMD_ENGINE"] === "jsc" ? "both" : "weights")
    : undefined;
  const mode = process.env["AS_SIMD_ADLER_BYTE_DOT"] ?? preset;
  return mode === "weights" || mode === "both" ? mode : undefined;
}

function constantBytes(m: b.Module, expr: number): number[] | undefined {
  const n = b.getExpressionInfo(expr) as b.ConstInfo;
  if (n.id === b.ConstId && Array.isArray(n.value)) return n.value.map(byte => byte & 255);
  const byte = integerSplat(m, expr, 8);
  return byte === undefined ? undefined : new Array<number>(16).fill(byte & 255);
}

function boundedWeights(m: b.Module, expr: number): boolean {
  const n = b.getExpressionInfo(expr);
  const value = n.id === b.LocalSetId && (n as b.LocalSetInfo).isTee ? (n as b.LocalSetInfo).value : expr;
  const bounded = (value: number) => constantBytes(m, value)?.every(byte => byte < 128);
  if (bounded(value)) return true;
  const op = b.getExpressionInfo(value) as b.BinaryInfo;
  return op.id === b.BinaryId && (op.op === b.AndVec128 || op.op === b.MinUVecI8x16) &&
    !!(bounded(op.left) || bounded(op.right));
}

function byteOperands(expr: number): b.BinaryInfo | undefined {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id === b.BinaryId && n.op === b.DotSVecI16x8ToVecI32x4) return n;
  const pair = n as unknown as b.UnaryInfo;
  if (pair.id !== b.UnaryId || pair.op !== b.ExtAddPairwiseSVecI16x8ToI32x4) return;
  const product = b.getExpressionInfo(pair.value) as b.BinaryInfo;
  return product.id === b.BinaryId && product.op === b.MulVecI16x8 ? product : undefined;
}

function sourcePair(low: number, high: number): { value: number; unsigned: boolean } | undefined {
  const lo = b.getExpressionInfo(low) as b.UnaryInfo;
  const hi = b.getExpressionInfo(high) as b.UnaryInfo;
  if (lo.id !== b.UnaryId || hi.id !== b.UnaryId) return;
  const unsigned = lo.op === b.ExtendLowUVecI8x16ToVecI16x8;
  if (!unsigned && lo.op !== b.ExtendLowSVecI8x16ToVecI16x8) return;
  if (hi.op !== (unsigned ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendHighSVecI8x16ToVecI16x8)) return;
  const first = b.getExpressionInfo(lo.value) as b.LocalGetInfo;
  const second = b.getExpressionInfo(hi.value) as b.LocalGetInfo;
  if (first.id === b.LocalGetId && second.id === b.LocalGetId && first.index === second.index)
    return { value: lo.value, unsigned };
  // Evaluate the low-half tee once, preserving its live assignment.
  const tee = first as unknown as b.LocalSetInfo;
  if (tee.id === b.LocalSetId && tee.isTee && second.id === b.LocalGetId && tee.index === second.index)
    return { value: lo.value, unsigned };
  return;
}

function weightConstants(m: b.Module, low: number, high: number): number[] | undefined {
  const halves: number[][] = [];
  for (const [half, expr] of [low, high].entries()) {
    const extend = b.getExpressionInfo(expr) as b.UnaryInfo;
    const extendOps = half ? [b.ExtendHighUVecI8x16ToVecI16x8, b.ExtendHighSVecI8x16ToVecI16x8] :
      [b.ExtendLowUVecI8x16ToVecI16x8, b.ExtendLowSVecI8x16ToVecI16x8];
    if (extend.id === b.UnaryId && extendOps.includes(extend.op)) {
      const bytes = constantBytes(m, extend.value)?.slice(8 * half, 8 * (half + 1));
      if (!bytes || bytes.some(v => v >= 128)) return;
      halves.push(bytes);
      continue;
    }
    const splat = integerSplat(m, expr, 16);
    if (splat !== undefined) {
      if (splat < 0 || splat > 127) return;
      halves.push(new Array<number>(8).fill(splat));
      continue;
    }
    const bytes = constantBytes(m, expr);
    if (!bytes || bytes.some((v, i) => i % 2 ? v !== 0 : v > 127)) return;
    halves.push(bytes.filter((_, i) => i % 2 === 0));
  }
  return halves.flat();
}

function stableWeightOperand(m: b.Module, first: number, second: number): boolean {
  const weight = b.getExpressionInfo(second) as b.LocalSetInfo;
  if (weight.id !== b.LocalSetId) return true;
  const sample = b.getExpressionInfo(first) as b.LocalSetInfo | b.LocalGetInfo;
  if (sample.index === weight.index) return false;
  const mask = b.getExpressionInfo(weight.value) as b.BinaryInfo;
  if (mask.id !== b.BinaryId) return false;
  return [mask.left, mask.right].every(expr => {
    const n = b.getExpressionInfo(expr) as b.LoadInfo;
    if (n.id === b.LocalGetId || constantBytes(m, expr)) return true;
    if (n.id !== b.LoadId || n.isAtomic) return false;
    const address = b.getExpressionId(n.ptr);
    return address === b.LocalGetId || address === b.ConstId;
  });
}

/** Fuse the two conventional signed halfword dot products into byte pairs.
 * Coefficients below 128 also guarantee that signed adjacent products fit. */
export function fuseNarrowByteDots(m: b.Module, expr: number): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
  if (!low || !high) return expr;
  const samples = sourcePair(low.left, high.left);
  if (!samples) return expr;
  const coefficients = weightConstants(m, low.right, high.right);
  const weights = coefficients ? { value: m.v128.const(coefficients), unsigned: true } :
    sourcePair(low.right, high.right);
  if (!weights || !boundedWeights(m, weights.value)) return expr;
  // A second tee must leave the first operand's local unchanged.
  if (!coefficients && !stableWeightOperand(m, samples.value, weights.value)) return expr;
  if (samples.unsigned && (!coefficients || coefficients.some((c, i) => i % 2 === 0 && c + coefficients[i + 1] > 128)))
    return expr;
  const input = samples.unsigned ? signedByteBias(m, samples.value) : samples.value;
  const dot = raw._BinaryenBinary(m.ptr, b.RelaxedDotI8x16I7x16SToVecI16x8, input, weights.value);
  if (!samples.unsigned) return dot;
  const corrections = coefficients!.flatMap((c, i, all) => {
    if (i % 2) return [];
    const bias = (c + all[i + 1]) * 128;
    return [bias & 255, bias >>> 8];
  });
  return m.i16x8.add(dot, m.v128.const(corrections));
}

export function widenRelaxedByteDots(m: b.Module, expr: number): number {
  const sum = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (sum.op !== b.ExtAddPairwiseSVecI16x8ToI32x4) return expr;
  const dot = b.getExpressionInfo(sum.value) as b.BinaryInfo;
  if (dot.id !== b.BinaryId || dot.op !== b.RelaxedDotI8x16I7x16SToVecI16x8 ||
      !boundedWeights(m, dot.right)) return expr;
  // The i32 dot instruction includes the same adjacent i16 reduction.
  return relaxedByteDotAdd(m, dot.left, dot.right, m.i32x4.splat(m.i32.const(0)));
}

type Interval = readonly [number, number];

function signedLaneRange(expr: number): Interval {
  const node = b.getExpressionInfo(expr);
  if (node.id === b.LocalSetId && (node as b.LocalSetInfo).isTee)
    return signedLaneRange((node as b.LocalSetInfo).value);
  if (node.id === b.UnaryId || node.id === b.SIMDLoadId) {
    switch ((node as b.UnaryInfo | b.SIMDLoadInfo).op) {
      case b.ExtendLowSVecI8x16ToVecI16x8:
      case b.ExtendHighSVecI8x16ToVecI16x8:
      case b.Load8x8SVec128:
        return [-128, 127];
      case b.ExtendLowUVecI8x16ToVecI16x8:
      case b.ExtendHighUVecI8x16ToVecI16x8:
      case b.Load8x8UVec128:
        return [0, 255];
      case b.SplatVecI16x8: {
        const scalar = b.getExpressionInfo(
          (node as b.UnaryInfo).value,
        ) as b.ConstInfo;
        if (scalar.id === b.ConstId && typeof scalar.value === "number") {
          const lane = (scalar.value << 16) >> 16;
          return [lane, lane];
        }
      }
    }
  }
  return [-32768, 32767];
}

// Dot products widen before multiplication. Prove that each narrow product
// survives the original signed or unsigned extension with the same value.
export function fusePairwiseProduct(
  module: b.Module,
  reduction: b.UnaryInfo,
  expr: number,
): number {
  const signed = reduction.op === b.ExtAddPairwiseSVecI16x8ToI32x4;
  if (!signed && reduction.op !== b.ExtAddPairwiseUVecI16x8ToI32x4) return expr;
  const mul = b.getExpressionInfo(reduction.value) as b.BinaryInfo;
  if (mul.id !== b.BinaryId || mul.op !== b.MulVecI16x8) return expr;
  const [leftMin, leftMax] = signedLaneRange(mul.left);
  const [rightMin, rightMax] = signedLaneRange(mul.right);
  const products = [
    leftMin * rightMin,
    leftMin * rightMax,
    leftMax * rightMin,
    leftMax * rightMax,
  ];
  if (
    Math.min(...products) < (signed ? -32768 : 0) ||
    Math.max(...products) > (signed ? 32767 : 65535)
  )
    return expr;
  return module.i32x4.dot_i16x8_s(mul.left, mul.right);
}
