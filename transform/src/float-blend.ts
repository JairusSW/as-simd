import b from "assemblyscript/binaryen";
import { constantF32Splat } from "./exact-float-integer.js";
import { packedQuarterAverage, preservesLocal, sameInputs } from "./packed-arithmetic.js";
import { ExpressionRewriter } from "./visitor.js";

export type FloatBlendSchedule = "half-up" | "ceil" | "signed-half-up";
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

export function exposeByteFloatBlends(module: b.Module): void {
  class Candidates extends ExpressionRewriter {
    private packs = false;
    private rounds = false;

    runFunction(func: number): void {
      this.packs = false;
      this.rounds = false;
      super.runFunction(func);
      if (this.packs && this.rounds)
        this.module.runPassesOnFunction(func, ["precompute-propagate", "remove-unused-brs", "merge-blocks", "simplify-locals", "vacuum"]);
    }

    protected rewrite(expr: number): number {
      const id = b.getExpressionId(expr);
      if (id === b.BinaryId) {
        const op = (b.getExpressionInfo(expr) as b.BinaryInfo).op;
        this.packs ||= op === b.NarrowSVecI16x8ToVecI8x16 || op === b.NarrowUVecI16x8ToVecI8x16;
      } else if (id === b.UnaryId) {
        this.rounds ||= (b.getExpressionInfo(expr) as b.UnaryInfo).op === b.NearestVecF32x4;
      }
      return expr;
    }
  }
  new Candidates(module).run();
}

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

function halfwordBlend(m: b.Module, expr: number) {
  const pack = b.getExpressionInfo(expr) as b.BinaryInfo;
  const signed = pack.op === b.NarrowSVecI32x4ToVecI16x8;
  if (pack.id !== b.BinaryId || (!signed && pack.op !== b.NarrowUVecI32x4ToVecI16x8)) return;
  const lo = half(m, pack.left, signed, false), hi = half(m, pack.right, signed, true);
  if (!lo || !hi) return;
  const equalWeights = lo.a.weight === lo.c.weight;
  const [first, second] = lo.a.weight === hi.a.weight ? [hi.a, hi.c] : [hi.c, hi.a];
  if (lo.a.weight !== first.weight || !sameInputs(lo.a.input, lo.c.input, first.input, second.input, equalWeights)) return;
  return { signed, equalWeights, first: lo.a.input, second: lo.c.input, heavyFirst: lo.a.weight >= lo.c.weight };
}

function vectorLocal(expr: number): number {
  return (b.getExpressionInfo(expr) as b.LocalGetInfo | b.LocalSetInfo).index;
}

function widenedBytes(expr: number, signed: boolean, high: boolean) {
  const tee = b.getExpressionInfo(expr) as b.LocalSetInfo;
  const op = signed ? high ? b.ExtendHighSVecI8x16ToVecI16x8 : b.ExtendLowSVecI8x16ToVecI16x8 :
    high ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendLowUVecI8x16ToVecI16x8;
  return unary(tee.id === b.LocalSetId && tee.isTee ? tee.value : expr, op);
}

function byteBlend(m: b.Module, pack: b.BinaryInfo, signed: boolean) {
  const lo = halfwordBlend(m, pack.left), hi = halfwordBlend(m, pack.right);
  if (!lo || !hi || (signed && (!lo.signed || !hi.signed)) || lo.equalWeights !== hi.equalWeights) return;
  const a = widenedBytes(lo.first, signed, false), c = widenedBytes(lo.second, signed, false);
  const x = widenedBytes(hi.first, signed, true), y = widenedBytes(hi.second, signed, true);
  if (!a || !c || !x || !y) return;
  const swapped = lo.heavyFirst !== hi.heavyFirst;
  if (!sameInputs(a, c, swapped ? y : x, swapped ? x : y, lo.equalWeights)) return;
  // The first high-half tee may overwrite its own byte vector, but it
  // must not change the second source before the original code reads it.
  if (!preservesLocal(hi.first, vectorLocal(y))) return;
  const first = vectorLocal(a), second = vectorLocal(c);
  // Keep the original halfword tees. A low-half tee must leave its
  // byte source intact until both low operands have been evaluated.
  const save = b.getExpressionInfo(lo.first) as b.LocalSetInfo;
  if (save.id === b.LocalSetId && save.index === first) return;
  // The second extension can assign its temporary after reading the bytes.
  const other = b.getExpressionInfo(lo.second) as b.LocalSetInfo;
  if (other.id === b.LocalSetId && (other.index === first || other.index === second)) return;
  const capture = ![hi.first, hi.second].every(expr => preservesLocal(expr, first) && preservesLocal(expr, second));
  return { signed, equalWeights: lo.equalWeights, heavy: lo.heavyFirst ? first : second,
    light: lo.heavyFirst ? second : first, low: [lo.first, lo.second], high: [hi.first, hi.second], capture };
}

function packedBlend(m: b.Module, func: number, bits: 8 | 16, signed: boolean, equalWeights: boolean,
  heavy: number, light: number, schedule: FloatBlendSchedule): number {
  const read = (index: number) => m.local.get(index, b.v128);
  const lanes = bits === 8 ? m.i8x16 : m.i16x8;
  const splat = (n: number) => lanes.splat(m.i32.const(n));
  const bias = (expr: number) => signed ? m.v128.xor(expr, splat(1 << (bits - 1))) : expr;
  const ceil = !equalWeights && (schedule === "ceil" || (schedule === "signed-half-up" && !signed));
  const average = equalWeights ? bias(lanes.avgr_u(bias(read(heavy)), bias(read(light)))) :
    packedQuarterAverage(m, bits, signed, ceil ? 3 : 2, read(heavy), read(heavy), read(light));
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
  return lanes.sub(save, m.v128.and(correction, splat(1)));
}

/** Lower exact dyadic blends rounded to even without widening the lanes. */
export function fuseFloatBlend(m: b.Module, func: number, expr: number, schedule: FloatBlendSchedule,
  bytes = false): number {
  if (!func) return expr;
  const pack = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (bytes && (pack.op === b.NarrowSVecI16x8ToVecI8x16 || pack.op === b.NarrowUVecI16x8ToVecI8x16)) {
    const pair = byteBlend(m, pack, pack.op === b.NarrowSVecI16x8ToVecI8x16);
    if (!pair) return expr;
    const body = pair.low.map(value => m.drop(value));
    let { heavy, light } = pair;
    if (pair.capture) {
      // A high-half tee can reuse the original local after widening it.
      // Save the byte vectors before that overwrite and keep the tee intact.
      heavy = raw._BinaryenFunctionAddVar(func, b.v128);
      light = raw._BinaryenFunctionAddVar(func, b.v128);
      body.push(m.local.set(heavy, m.local.get(pair.heavy, b.v128)),
        m.local.set(light, m.local.get(pair.light, b.v128)));
    }
    body.push(...pair.high.map(value => m.drop(value)),
      packedBlend(m, func, 8, pair.signed, pair.equalWeights, heavy, light, schedule));
    return m.block(null, body, b.v128);
  }
  const halfwords = halfwordBlend(m, expr);
  if (!halfwords) return expr;
  const first = vectorLocal(halfwords.first), second = vectorLocal(halfwords.second);
  const heavy = halfwords.heavyFirst ? first : second;
  const light = halfwords.heavyFirst ? second : first;
  const result = packedBlend(m, func, 16, halfwords.signed, halfwords.equalWeights, heavy, light, schedule);
  return m.block(null, [m.drop(halfwords.first), m.drop(halfwords.second), result], b.v128);
}
