import b from "assemblyscript/binaryen";
import { constantF32Splat } from "./exact-float-integer.js";
import { packedQuarterAverage, sameInputs } from "./packed-arithmetic.js";

export type FloatBlendSchedule = "half-up" | "ceil" | "signed-half-up";
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function unary(expr: number, op: number): number {
  const node = b.getExpressionInfo(expr) as b.UnaryInfo;
  return node.id === b.UnaryId && node.op === op ? node.value : 0;
}

function convertedHalf(conversion: number, signed: boolean, high: boolean): number {
  const extended = unary(conversion, b.ConvertSVecI32x4ToVecF32x4) ||
    (!signed ? unary(conversion, b.ConvertUVecI32x4ToVecF32x4) : 0);
  if (!extended) return 0;
  const op = signed ? high ? b.ExtendHighSVecI16x8ToVecI32x4 : b.ExtendLowSVecI16x8ToVecI32x4 :
    high ? b.ExtendHighUVecI16x8ToVecI32x4 : b.ExtendLowUVecI16x8ToVecI32x4;
  return unary(extended, op);
}

function term(m: b.Module, expr: number, signed: boolean, high: boolean) {
  const mul = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (mul.id !== b.BinaryId || mul.op !== b.MulVecF32x4) return;
  const right = constantF32Splat(m, mul.right);
  const weight = right ?? constantF32Splat(m, mul.left);
  if (weight !== 0.25 && weight !== 0.5 && weight !== 0.75) return;
  const input = convertedHalf(right === undefined ? mul.right : mul.left, signed, high);
  return input ? { input, weight } : undefined;
}

function half(m: b.Module, expr: number, signed: boolean, high: boolean) {
  const round = unary(expr, b.TruncSatSVecF32x4ToVecI32x4) ||
    (!signed ? unary(expr, b.TruncSatUVecF32x4ToVecI32x4) : 0);
  const input = round && unary(round, b.NearestVecF32x4);
  if (!input) return;
  const sum = b.getExpressionInfo(input) as b.BinaryInfo;
  if (sum.id !== b.BinaryId) return;
  if (sum.op === b.MulVecF32x4) {
    const pair = constantF32Splat(m, sum.right) === 0.5 ? sum.left :
      constantF32Splat(m, sum.left) === 0.5 ? sum.right : 0;
    if (!pair) return;
    const add = b.getExpressionInfo(pair) as b.BinaryInfo;
    if (add.id !== b.BinaryId || add.op !== b.AddVecF32x4) return;
    const a = convertedHalf(add.left, signed, high), c = convertedHalf(add.right, signed, high);
    return a && c ? { a: { input: a, weight: 0.5 }, c: { input: c, weight: 0.5 } } : undefined;
  }
  if (sum.op !== b.AddVecF32x4) return;
  const a = term(m, sum.left, signed, high);
  const c = term(m, sum.right, signed, high);
  return a && c && a.weight + c.weight === 1 ? { a, c } : undefined;
}

/** Lower exact dyadic blends rounded to even without widening the lanes. */
export function fuseFloatBlend(m: b.Module, func: number, expr: number, schedule: FloatBlendSchedule): number {
  if (!func) return expr;
  const pack = b.getExpressionInfo(expr) as b.BinaryInfo;
  const signed = pack.op === b.NarrowSVecI32x4ToVecI16x8;
  if (!signed && pack.op !== b.NarrowUVecI32x4ToVecI16x8) return expr;
  const lo = half(m, pack.left, signed, false), hi = half(m, pack.right, signed, true);
  if (!lo || !hi) return expr;
  const equalWeights = lo.a.weight === lo.c.weight;
  const [first, second] = lo.a.weight === hi.a.weight ? [hi.a, hi.c] : [hi.c, hi.a];
  if (lo.a.weight !== first.weight || !sameInputs(lo.a.input, lo.c.input, first.input, second.input, equalWeights)) return expr;

  const heavy = (lo.a.weight >= lo.c.weight ? first : second).input;
  const light = (lo.a.weight >= lo.c.weight ? second : first).input;
  const read = (expr: number) => m.local.get((b.getExpressionInfo(expr) as b.LocalGetInfo).index, b.v128);
  const lanes = m.i16x8;
  const splat = (n: number) => lanes.splat(m.i32.const(n));
  const bias = (expr: number) => signed ? m.v128.xor(expr, splat(0x8000)) : expr;
  const ceil = !equalWeights && (schedule === "ceil" || (schedule === "signed-half-up" && !signed));
  const average = equalWeights ? bias(lanes.avgr_u(bias(read(heavy)), bias(read(light)))) :
    packedQuarterAverage(m, 16, signed, ceil ? 3 : 2, read(heavy), read(heavy), read(light));
  const slot = raw._BinaryenFunctionAddVar(func, b.v128);
  const save = m.local.tee(slot, average, b.v128);
  const parity = m.local.get(slot, b.v128);
  let correction: number;
  if (ceil) {
    const residue = m.v128.and(lanes.sub(read(light), read(heavy)), splat(3));
    const r = raw._BinaryenFunctionAddVar(func, b.v128);
    const firstQuarter = lanes.eq(m.local.tee(r, residue, b.v128), splat(1));
    const halfTie = lanes.eq(m.local.get(r, b.v128), splat(2));
    correction = m.v128.or(firstQuarter, m.v128.and(halfTie, parity));
  } else {
    // The low bits can identify a half tie without reconstructing 3*a+b.
    const diff = m.v128.xor(read(heavy), read(light));
    const tie = equalWeights ? diff : lanes.eq(m.v128.and(diff, splat(3)), splat(2));
    correction = m.v128.and(tie, parity);
  }
  return m.block(null, [m.drop(lo.a.input), m.drop(lo.c.input),
    lanes.sub(save, m.v128.and(correction, splat(1)))], b.v128);
}
