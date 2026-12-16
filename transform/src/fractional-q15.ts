import b from "assemblyscript/binaryen";
import { constantF32Splat } from "./exact-float-integer.js";

type Rounding = "nearest" | "half-up" | "truncate-biased";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function unary(expr: number, op: number): number {
  const node = b.getExpressionInfo(expr) as b.UnaryInfo;
  return node.id === b.UnaryId && node.op === op ? node.value : 0;
}

function scaledHalf(m: b.Module, expr: number, high: boolean) {
  let product = unary(expr, b.TruncSatSVecF32x4ToVecI32x4);
  if (!product) return;
  let rounding: Rounding;
  const nearest = unary(product, b.NearestVecF32x4);
  const floor = unary(product, b.FloorVecF32x4);
  if (nearest) {
    rounding = "nearest";
    product = nearest;
  } else {
    // Accept floor(x * gain + 0.5) and trunc(x * gain - 0.5).
    const biased = b.getExpressionInfo(floor || unary(product, b.TruncVecF32x4) || product) as b.BinaryInfo;
    if (biased.id !== b.BinaryId) return;
    if (floor && biased.op === b.AddVecF32x4 && constantF32Splat(m, biased.left) === 0.5) {
      product = biased.right;
    } else {
      const literal = constantF32Splat(m, biased.right);
      if (!(floor ? biased.op === b.AddVecF32x4 && literal === 0.5 :
        biased.op === b.SubVecF32x4 && literal === 0.5 || biased.op === b.AddVecF32x4 && literal === -0.5)) return;
      product = biased.left;
    }
    rounding = floor ? "half-up" : "truncate-biased";
  }
  const mul = b.getExpressionInfo(product) as b.BinaryInfo;
  if (mul.id !== b.BinaryId || mul.op !== b.MulVecF32x4) return;
  const right = constantF32Splat(m, mul.right);
  const gain = right ?? constantF32Splat(m, mul.left);
  if (gain === undefined) return;
  const q15 = gain * 32768;
  if (!Number.isInteger(q15) || q15 <= 0 || q15 >= 32768) return;
  const divisor = q15 & -q15;
  const period = 32768 / divisor;
  // The original FP32 multiply and optional bias must be exact.
  if (32768 * (q15 / divisor) + (rounding === "nearest" ? 0 : period / 2) > 2 ** 24) return;
  const extended = unary(right === undefined ? mul.right : mul.left, b.ConvertSVecI32x4ToVecF32x4);
  const input = extended && unary(extended, high ? b.ExtendHighSVecI16x8ToVecI32x4 : b.ExtendLowSVecI16x8ToVecI32x4);
  return input ? { input, q15, period, rounding } : undefined;
}

/** Keep all eight halfwords packed through a single fractional gain. */
export function fuseFractionalQ15(m: b.Module, func: number, expr: number): number {
  const pack = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (pack.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const lo = scaledHalf(m, pack.left, false), hi = scaledHalf(m, pack.right, true);
  if (!lo || !hi || lo.q15 !== hi.q15 || lo.rounding !== hi.rounding) return expr;
  const first = b.getExpressionInfo(lo.input) as b.LocalGetInfo | b.LocalSetInfo;
  const second = b.getExpressionInfo(hi.input) as b.LocalGetInfo;
  if ((first.id !== b.LocalGetId && (first.id !== b.LocalSetId || !(first as b.LocalSetInfo).isTee)) ||
      second.id !== b.LocalGetId || first.index !== second.index) return expr;
  const h = m.i16x8;
  const splat = (x: number) => h.splat(m.i32.const(x));
  if (lo.rounding === "half-up") return h.q15mulr_sat_s(lo.input, splat(lo.q15));
  if (!func) return expr;
  // For odd k, x*k/period has a half tie exactly when x is congruent
  // to period/2. Q15 gives the upper result on a tie.
  const q = raw._BinaryenFunctionAddVar(func, b.v128);
  const save = m.local.tee(q, h.q15mulr_sat_s(lo.input, splat(lo.q15)), b.v128);
  const tie = h.eq(m.v128.and(m.local.get(first.index, b.v128), splat(lo.period - 1)), splat(lo.period / 2));
  const rounded = m.local.get(q, b.v128);
  if (lo.rounding === "nearest") return h.sub(save, m.v128.and(tie, m.v128.and(rounded, splat(1))));
  // trunc(z - 0.5) is one below floor(z + 0.5) when that result is
  // positive or z is a half tie. The comparison masks encode -1.
  return h.add(save, m.v128.or(tie, h.gt_s(rounded, splat(0))));
}
