import b from "assemblyscript/binaryen";
import { binary, constant } from "./byte-loop.js";
import { integerSplat } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { LocalReadCounts } from "./mixed-lanes.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  _BinaryenSIMDTernary(module: number, op: number, a: number, b: number, c: number): number;
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenExpressionGetSideEffects(expr: number, module: number): number;
  SideEffects: { WritesLocal: number };
};

type HalfwordField = { input: number; local: number; half: number; mask: number; factor: number };

function halfwordField(m: b.Module, expr: number): HalfwordField | undefined {
  let factor = 1;
  if (b.getExpressionId(expr) === b.SIMDShiftId) {
    const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
    if (shift.op !== b.ShlVecI32x4 || b.getExpressionId(shift.shift) !== b.ConstId) return;
    const count = (b.getExpressionInfo(shift.shift) as b.ConstInfo).value;
    if (typeof count !== "number" || count < 0 || count > 14) return;
    factor = 2 ** count;
    expr = shift.vec;
  }
  const masked = binary(expr, b.AndVec128);
  if (!masked) return;
  let mask = integerSplat(m, masked.right, 32);
  let input = masked.left;
  if (mask === undefined) {
    mask = integerSplat(m, masked.left, 32);
    input = masked.right;
  }
  if (mask === undefined || !mask || mask > 0x7fff) return;
  let half = 0;
  if (b.getExpressionId(input) === b.SIMDShiftId) {
    const shift = b.getExpressionInfo(input) as b.SIMDShiftInfo;
    if (shift.op !== b.ShrUVecI32x4 || !constant(shift.shift, 16)) return;
    input = shift.vec;
    half = 1;
  }
  if (b.getExpressionId(input) !== b.LocalGetId) return;
  return { input, local: (b.getExpressionInfo(input) as b.LocalGetInfo).index, half, mask, factor };
}

/** Pack fields from the two unsigned halves of each word with a signed dot. */
export function fuseHalfwordFields(m: b.Module, expr: number): number {
  const combine = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (combine.op !== b.OrVec128 && combine.op !== b.XorVec128 && combine.op !== b.AddVecI32x4) return expr;
  const a = halfwordField(m, combine.left);
  const bField = a && halfwordField(m, combine.right);
  if (!a || !bField || a.local !== bField.local || a.half === bField.half) return expr;
  if (combine.op !== b.AddVecI32x4 && ((a.mask * a.factor) & (bField.mask * bField.factor))) return expr;
  const [low, high] = a.half ? [bField, a] : [a, bField];
  // The sign bit of each halfword is masked off, and both factors fit i16.
  const input = m.v128.and(low.input, m.i32x4.splat(m.i32.const(low.mask | (high.mask << 16))));
  const pair = [low.factor & 255, low.factor >>> 8, high.factor & 255, high.factor >>> 8];
  return m.i32x4.dot_i16x8_s(input, m.v128.const([...pair, ...pair, ...pair, ...pair]));
}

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

export function constantBytes(m: b.Module, expr: number): number[] | undefined {
  let n = b.getExpressionInfo(expr);
  if (n.id === b.GlobalGetId) {
    const global = b.getGlobalInfo(m.getGlobal((n as b.GlobalGetInfo).name));
    if (global.mutable || !global.init) return;
    n = b.getExpressionInfo(global.init);
  }
  const constant = n as b.ConstInfo;
  if (constant.id === b.ConstId && Array.isArray(constant.value)) return constant.value.map(byte => byte & 255);
  for (const width of [8, 16, 32] as const) {
    const lane = integerSplat(m, expr, width);
    if (lane !== undefined)
      return Array.from({ length: 16 }, (_, i) => (lane >>> ((i % (width / 8)) * 8)) & 255);
  }
  return undefined;
}

type BoundedLocal = (index: number) => boolean;

class DotLocalWrites extends ExpressionRewriter {
  complete = true;
  constructor(m: b.Module, private readonly write: (set: b.LocalSetInfo) => void) { super(m); }

  inspect(expr: number): void { this.visit(expr); }

  protected visit(expr: number): number {
    if (!expr || !this.complete) return expr;
    const id = b.getExpressionId(expr);
    if (!vectorLoopExpressions.has(id) && id !== b.CallId && id !== b.CallIndirectId) {
      this.complete = !(raw._BinaryenExpressionGetSideEffects(expr, this.module.ptr) & raw.SideEffects.WritesLocal);
      return expr;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) === b.LocalSetId) this.write(b.getExpressionInfo(expr) as b.LocalSetInfo);
    return expr;
  }
}

function mayWriteLocal(m: b.Module, expr: number, index: number): boolean {
  if (!(raw._BinaryenExpressionGetSideEffects(expr, m.ptr) & raw.SideEffects.WritesLocal)) return false;
  const writes = new DotLocalWrites(m, set => { if (set.index === index) writes.complete = false; });
  writes.inspect(expr);
  return !writes.complete;
}

/** A non-parameter local begins at zero and remains bounded if all writes are bounded literals. */
export function boundedByteLocals(m: b.Module, func: number): Set<number> {
  const info = b.getFunctionInfo(func);
  const params = b.expandType(info.params).length;
  const bounded = new Set<number>();
  for (const [i, type] of info.vars.entries()) if (type === b.v128) bounded.add(params + i);
  const writes = new DotLocalWrites(m, set => {
    if (bounded.has(set.index) && !constantBytes(m, set.value)?.every(byte => byte < 128)) bounded.delete(set.index);
  });
  writes.inspect(info.body);
  return writes.complete ? bounded : new Set();
}

function boundedWeights(m: b.Module, expr: number, local?: BoundedLocal, lookups = true): boolean {
  const n = b.getExpressionInfo(expr);
  const value = n.id === b.LocalSetId && (n as b.LocalSetInfo).isTee ? (n as b.LocalSetInfo).value : expr;
  const bounded = (value: number): boolean => {
    const node = b.getExpressionInfo(value);
    if (node.id === b.LocalGetId && local?.((node as b.LocalGetInfo).index)) return true;
    const literal = node.id === b.LocalSetId && (node as b.LocalSetInfo).isTee ? (node as b.LocalSetInfo).value : value;
    return constantBytes(m, literal)?.every(byte => byte < 128) ?? false;
  };
  if (bounded(value)) return true;
  const op = b.getExpressionInfo(value) as b.BinaryInfo;
  if (op.id !== b.BinaryId) return false;
  if (op.op === b.SwizzleVecI8x16 || op.op === b.RelaxedSwizzleVecI8x16)
    return lookups && bounded(op.left);
  return (op.op === b.AndVec128 || op.op === b.MinUVecI8x16) && !!(bounded(op.left) || bounded(op.right));
}

type StrictDotSchedule = "pack" | "shuffle" | "guard";

export function strictByteDotSchedule(m: b.Module): StrictDotSchedule | undefined {
  if (!(m.getFeatures() & b.Features.RelaxedSIMD)) return;
  const setting = process.env["AS_SIMD_STRICT_BYTE_DOTS"];
  if (setting !== undefined)
    return setting === "pack" || setting === "shuffle" || setting === "guard" ? setting : undefined;
  // Explicit relaxed schedules remain available for engine comparisons.
  const adler = process.env["AS_SIMD_ADLER_BYTE_DOT"];
  if (process.env["AS_SIMD_BYTE_DOT"] === "1" || adler === "weights" || adler === "both") return;
  return simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "wago" ? "pack" : undefined;
}

export class StrictByteDots extends ExpressionRewriter {
  rewrites = 0;

  constructor(module: b.Module, private readonly schedule: StrictDotSchedule) {
    super(module);
  }

  protected visit(expr: number): number {
    if (expr && b.getExpressionId(expr) === b.BinaryId) {
      const add = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (add.op === b.AddVecI16x8) {
        const dot = b.getExpressionInfo(add.left) as b.BinaryInfo;
        if (dot.id === b.BinaryId && dot.op === b.RelaxedDotI8x16I7x16SToVecI16x8) {
          const unsigned = this.unsignedSamples(dot, add.right);
          if (unsigned) return this.lower(this.visit(unsigned), this.visit(dot.right), 0, true);
        }
      }
    }
    return super.visit(expr);
  }

  private unsignedSamples(dot: b.BinaryInfo, correction: number): number {
    const signed = b.getExpressionInfo(dot.left) as b.BinaryInfo;
    if (signed.id !== b.BinaryId || signed.op !== b.XorVec128 ||
        !constantBytes(this.module, signed.right)?.every(byte => byte === 128)) return 0;
    const weights = constantBytes(this.module, dot.right);
    const bias = constantBytes(this.module, correction);
    if (!weights || !bias || weights.some(byte => byte > 127)) return 0;
    for (let i = 0; i < 16; i += 2) {
      const sum = weights[i] + weights[i + 1];
      if (sum > 128 || (bias[i] | (bias[i + 1] << 8)) !== sum * 128) return 0;
    }
    return signed.left;
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    if (id === b.BinaryId) {
      const dot = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (dot.op === b.RelaxedDotI8x16I7x16SToVecI16x8)
        return this.lowerIfBounded(expr, dot.left, dot.right, 0);
    } else if (id === b.SIMDTernaryId) {
      const dot = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
      if (dot.op === b.RelaxedDotI8x16I7x16AddSToVecI32x4)
        return this.lowerIfBounded(expr, dot.a, dot.b, dot.c);
    }
    return expr;
  }

  private lowerIfBounded(expr: number, input: number, weights: number, accumulator: number): number {
    if (boundedWeights(this.module, weights)) return this.lower(input, weights, accumulator, false);
    if (this.schedule !== "guard" || constantBytes(this.module, weights)) return expr;
    return this.lower(input, weights, accumulator, false, true);
  }

  private lower(input: number, weights: number, accumulator: number, unsigned: boolean, guard = false): number {
    const m = this.module;
    const { i16x8: half, i32x4: word } = m;
    const slot = () => raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
    const get = (index: number) => m.local.get(index, b.v128);
    // Snapshot both values before using either twice. In particular, the
    // weights may change a local read by the first operand.
    const a = slot(), bInput = slot();
    const statements = [m.local.set(a, input), m.local.set(bInput, weights)];
    let acc = accumulator;
    if (guard && accumulator) {
      const saved = slot();
      statements.push(m.local.set(saved, accumulator));
      acc = get(saved);
    }
    const extendLow = unsigned ? half.extend_low_i8x16_u : half.extend_low_i8x16_s;
    const extendHigh = unsigned ? half.extend_high_i8x16_u : half.extend_high_i8x16_s;
    const low = word.dot_i16x8_s(extendLow(get(a)), half.extend_low_i8x16_u(get(bInput)));
    const high = word.dot_i16x8_s(extendHigh(get(a)), half.extend_high_i8x16_u(get(bInput)));
    let result: number;
    if (accumulator && this.schedule === "shuffle") {
      const lo = slot(), hi = slot();
      statements.push(m.local.set(lo, low), m.local.set(hi, high));
      const gather = (offset: number) => m.i8x16.shuffle(get(lo), get(hi),
        Array.from({ length: 16 }, (_, i) => 8 * (i >>> 2) + offset + (i & 3)));
      result = word.add(gather(0), gather(4));
    } else {
      const pairs = half.narrow_i32x4_s(low, high);
      result = accumulator ? word.extadd_pairwise_i16x8_s(pairs) : pairs;
    }
    if (acc) result = word.add(result, acc);
    if (guard) {
      const slow = acc ? relaxedByteDotAdd(m, get(a), get(bInput), m.copyExpression(acc)) :
        raw._BinaryenBinary(m.ptr, b.RelaxedDotI8x16I7x16SToVecI16x8, get(a), get(bInput));
      result = m.if(m.i32.eqz(m.i8x16.bitmask(get(bInput))), result, slow);
    }
    this.rewrites++;
    return m.block(null, [...statements, result], b.v128);
  }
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
  return sample.index !== weight.index && !mayWriteLocal(m, weight.value, sample.index);
}

/** Read the two byte vectors entering a half-register dot. A widened
 * product is exact in the original halfword if its sum extends it with
 * the same signedness. Unsigned by unsigned occupies all 16 bits. */
function byteHalfDot(expr: number, high: boolean) {
  const dot = binary(expr, b.DotSVecI16x8ToVecI32x4);
  if (!dot && b.getExpressionId(expr) !== b.UnaryId) return;
  const sum = dot ? undefined : b.getExpressionInfo(expr) as b.UnaryInfo;
  const unsignedSum = sum?.op === b.ExtAddPairwiseUVecI16x8ToI32x4;
  if (sum && (sum.id !== b.UnaryId ||
      (!unsignedSum && sum.op !== b.ExtAddPairwiseSVecI16x8ToI32x4))) return;
  const product = dot ?? binary(sum!.value, b.MulVecI16x8);
  if (!product) {
    const op = unsignedSum
      ? high ? b.ExtMulHighUVecI16x8 : b.ExtMulLowUVecI16x8
      : high ? b.ExtMulHighSVecI16x8 : b.ExtMulLowSVecI16x8;
    const wide = binary(sum!.value, op);
    if (!wide) return;
    return { a: wide.left, b: wide.right, signedA: !unsignedSum, signedB: !unsignedSum };
  }
  if (b.getExpressionId(product.left) !== b.UnaryId || b.getExpressionId(product.right) !== b.UnaryId) return;
  const left = b.getExpressionInfo(product.left) as b.UnaryInfo;
  const right = b.getExpressionInfo(product.right) as b.UnaryInfo;
  const signed = high ? b.ExtendHighSVecI8x16ToVecI16x8 : b.ExtendLowSVecI8x16ToVecI16x8;
  const unsigned = high ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendLowUVecI8x16ToVecI16x8;
  if ((left.op !== signed && left.op !== unsigned) ||
      (right.op !== signed && right.op !== unsigned)) return;
  const signedA = left.op === signed, signedB = right.op === signed;
  if (!dot && unsignedSum === (signedA || signedB)) return;
  return { a: left.value, b: right.value, signedA, signedB };
}

function wideByteHalfDot(m: b.Module, a: number, c: number, signedA: boolean, signedB: boolean, high: boolean): number {
  const half = m.i16x8;
  const extend = (value: number, signed: boolean) => high
    ? (signed ? half.extend_high_i8x16_s : half.extend_high_i8x16_u)(value)
    : (signed ? half.extend_low_i8x16_s : half.extend_low_i8x16_u)(value);
  return m.i32x4.dot_i16x8_s(extend(a, signedA), extend(c, signedB));
}

export class BaseByteDots extends ExpressionRewriter {
  rewrites = 0;
  private scanned = 0;
  private localReads: LocalReadCounts | undefined;

  constructor(module: b.Module, private readonly splitHalves: boolean, private readonly mixed = false) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const m = this.module;
    const sum = binary(expr, b.AddVecI32x4);
    if (!sum || b.getExpressionId(sum.left) !== b.SIMDShuffleId ||
        b.getExpressionId(sum.right) !== b.SIMDShuffleId) return expr;
    const first = b.getExpressionInfo(sum.left) as b.SIMDShuffleInfo;
    const second = b.getExpressionInfo(sum.right) as b.SIMDShuffleInfo;
    const parity = first.mask[0];
    if (parity !== 0 && parity !== 4) return expr;
    for (let i = 0; i < 16; i++) {
      const byte = 8 * (i >>> 2) + (i & 3);
      if (first.mask[i] !== byte + parity || second.mask[i] !== byte + 4 - parity) return expr;
    }
    const lo = b.getExpressionInfo(first.left) as b.LocalSetInfo;
    const hi = b.getExpressionInfo(first.right) as b.LocalSetInfo;
    const local = (value: number): number | undefined => b.getExpressionId(value) === b.LocalGetId
      ? (b.getExpressionInfo(value) as b.LocalGetInfo).index : undefined;
    if (lo.id !== b.LocalSetId || hi.id !== b.LocalSetId || !lo.isTee || !hi.isTee ||
        lo.index === hi.index || local(second.left) !== lo.index || local(second.right) !== hi.index) return expr;
    const low = byteHalfDot(lo.value, false), high = byteHalfDot(hi.value, true);
    if (!low || !high || low.signedA !== high.signedA || low.signedB !== high.signedB) return expr;
    if (!this.mixed && low.signedA !== low.signedB) return expr;
    if (this.splitHalves) {
      if (binary(lo.value, b.DotSVecI16x8ToVecI32x4) && binary(hi.value, b.DotSVecI16x8ToVecI32x4)) return expr;
      const lower = wideByteHalfDot(m, low.a, low.b, low.signedA, low.signedB, false);
      const upper = wideByteHalfDot(m, high.a, high.b, high.signedA, high.signedB, true);
      this.rewrites++;
      return m.i32x4.add(m.i8x16.shuffle(m.local.tee(lo.index, lower, b.v128),
        m.local.tee(hi.index, upper, b.v128), Array.from(first.mask)), sum.right);
    }
    const a = local(high.a), c = local(high.b);
    const holds = (value: number, index: number) => {
      if (local(value) === index) return true;
      if (b.getExpressionId(value) !== b.LocalSetId) return false;
      const info = b.getExpressionInfo(value) as b.LocalSetInfo;
      return info.isTee && info.index === index;
    };
    if (a === undefined || c === undefined || a === lo.index || c === lo.index ||
        !holds(low.a, a) || !holds(low.b, c) || mayWriteLocal(m, low.b, a)) return expr;
    // If either half remains live, computing the parity dots would
    // duplicate arithmetic. The second shuffle must be its only reader.
    if (this.scanned !== this.currentFunction) {
      this.scanned = this.currentFunction;
      this.localReads = new LocalReadCounts(m);
      this.localReads.scan(this.currentFunction);
    }
    if (!this.localReads?.complete || this.localReads.counts.get(lo.index) !== 1 ||
        this.localReads.counts.get(hi.index) !== 1) return expr;

    const result = (index: number, signed: boolean, odd: boolean) => {
      const input = m.local.get(index, b.v128);
      const eight = m.i32.const(8);
      if (odd) return (signed ? m.i16x8.shr_s : m.i16x8.shr_u)(input, eight);
      return signed ? m.i16x8.shr_s(m.i16x8.shl(input, eight), m.i32.const(8))
        : m.v128.and(input, m.i16x8.splat(m.i32.const(255)));
    };
    const capture = (value: number) => {
      const slot = raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
      return { slot, store: m.local.set(slot, value) };
    };
    const left = capture(low.a), right = capture(low.b);
    const dot = (odd: boolean) => m.i32x4.dot_i16x8_s(
      result(left.slot, low.signedA, odd), result(right.slot, low.signedB, odd),
    );
    this.rewrites++;
    return m.block(null, [
      left.store, right.store, m.i32x4.add(dot(false), dot(true)),
    ], b.v128);
  }
}

function repeatedDifferenceScale(m: b.Module, low: number, high: number): number | undefined {
  const first = constantBytes(m, low), second = constantBytes(m, high);
  if (!first || !second || first.length !== 16 || second.length !== 16) return;
  const signed = (vector: number[], i: number) => ((vector[i] | (vector[i + 1] << 8)) << 16) >> 16;
  const scale = signed(first, 0);
  if (!scale || Math.abs(scale) > 128) return;
  for (const vector of [first, second]) {
    for (let i = 0; i < 16; i += 2) {
      if (signed(vector, i) !== (i % 4 === 0 ? scale : -scale)) return;
    }
  }
  return scale;
}

/** Convert opposite-weight byte pairs to a vector of scaled differences. */
export function fuseByteDifferences(m: b.Module, expr: number): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
  if (!low || !high) return expr;
  let samples = sourcePair(low.left, high.left);
  let scale = repeatedDifferenceScale(m, low.right, high.right);
  if (!samples || scale === undefined) {
    samples = sourcePair(low.right, high.right);
    scale = repeatedDifferenceScale(m, low.left, high.left);
  }
  if (!samples || scale === undefined) return expr;
  const half = m.i16x8;
  // Complement the odd byte. The pair sum is a-b-1 for signed bytes
  // or a-b+255 for unsigned bytes. The exact final magnitude is <=32640.
  const input = m.v128.xor(samples.value, half.splat(m.i32.const(0xff00)));
  const sum = samples.unsigned ? half.extadd_pairwise_i8x16_u(input) : half.extadd_pairwise_i8x16_s(input);
  const correction = (samples.unsigned ? -255 : 1) * scale;
  const scaled = scale === 1 ? sum : half.mul(sum, half.splat(m.i32.const(scale)));
  return half.add(scaled, half.splat(m.i32.const(correction)));
}

function pairCoefficients(m: b.Module, expr: number): number[] | undefined {
  const bytes = constantBytes(m, expr);
  if (bytes?.length === 16)
    return Array.from({ length: 8 }, (_, i) => ((bytes[2 * i] | (bytes[2 * i + 1] << 8)) << 16) >> 16);
  const splat = integerSplat(m, expr, 16);
  return splat === undefined ? undefined : new Array<number>(8).fill((splat << 16) >> 16);
}

function bytePairInputs(m: b.Module, low: b.BinaryInfo, high: b.BinaryInfo) {
  for (const [sample, weight, weightsFirst] of [[low.left, low.right, false], [low.right, low.left, true]] as const) {
    const node = b.getExpressionInfo(weight) as b.LocalSetInfo;
    const assignment = node.id === b.LocalSetId && node.isTee ? node : undefined;
    const first = pairCoefficients(m, assignment?.value ?? weight);
    if (!first) continue;
    for (const [other, coefficient] of [[high.left, high.right], [high.right, high.left]]) {
      const samples = sourcePair(sample, other);
      if (!samples) continue;
      const use = b.getExpressionInfo(coefficient) as b.LocalGetInfo;
      const source = b.getExpressionInfo(samples.value) as b.LocalGetInfo | b.LocalSetInfo;
      if (assignment?.index === source.index) continue;
      const reuse = assignment && use.id === b.LocalGetId && use.index === assignment.index;
      if (reuse && weightsFirst && source.id === b.LocalSetId &&
          (raw._BinaryenExpressionGetSideEffects((source as b.LocalSetInfo).value, m.ptr) & raw.SideEffects.WritesLocal))
        continue;
      const second = reuse ? first : pairCoefficients(m, coefficient);
      if (second) return { samples, weights: [...first, ...second], assignment, weightsFirst, source };
    }
  }
  return undefined;
}

/** Fuse bounded constant byte filters without a widened result or narrow. */
export function fuseConstantBytePairs(m: b.Module, expr: number): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
  if (!low || !high) return expr;
  const plan = bytePairInputs(m, low, high);
  if (!plan) return expr;
  const { samples, weights, assignment, weightsFirst, source } = plan;
  const even = weights.filter((_, i) => i % 2 === 0);
  const odd = weights.filter((_, i) => i % 2 !== 0);
  const min = samples.unsigned ? 0 : -128;
  const max = samples.unsigned ? 255 : 127;
  for (let i = 0; i < 8; i++) {
    const x = even[i], y = odd[i];
    const lo = Math.min(x * min, x * max) + Math.min(y * min, y * max);
    const hi = Math.max(x * min, x * max) + Math.max(y * min, y * max);
    if (lo < -32768 || hi > 32767) return expr;
  }

  const half = m.i16x8;
  let input = samples.value;
  const setup: number[] = [];
  if (assignment) {
    // Exposed constant locals can appear as a tee in the low dot and a get
    // in the high dot. Keep the assignment and preserve the operand order.
    if (!weightsFirst && source.id === b.LocalSetId) {
      setup.push(m.drop(input));
      input = m.local.get(source.index, b.v128);
    }
    setup.push(m.local.set(assignment.index, assignment.value));
  }
  const finish = (result: number) => setup.length ? m.block(null, [...setup, result], b.v128) : result;
  const vec = (values: number[]) => m.v128.const(values.flatMap(value => [value & 255, (value >> 8) & 255]));
  const mul = (value: number, factors: number[]) => {
    const factor = factors[0];
    if (factor > 0 && !(factor & (factor - 1)) && factors.every(weight => weight === factor))
      return factor === 1 ? value : half.shl(value, m.i32.const(Math.log2(factor)));
    return half.mul(value, vec(factors));
  };
  if (even.every((weight, i) => Math.abs(weight) === Math.abs(odd[i]))) {
    const subtract = even.map((weight, i) => weight !== odd[i]);
    const adjusted = subtract.some(Boolean)
      ? m.v128.xor(input, vec(subtract.map(lane => lane ? 0xff00 : 0))) : input;
    const pairs = samples.unsigned ? half.extadd_pairwise_i8x16_u(adjusted) : half.extadd_pairwise_i8x16_s(adjusted);
    const scaled = mul(pairs, even);
    const correction = even.map((weight, i) => subtract[i] ? (samples.unsigned ? -255 : 1) * weight : 0);
    return finish(correction.some(Boolean) ? half.add(scaled, vec(correction)) : scaled);
  }

  const left = (value: number) => samples.unsigned
    ? m.v128.and(value, half.splat(m.i32.const(255))) : half.shr_s(half.shl(value, m.i32.const(8)), m.i32.const(8));
  const right = (value: number) => (samples.unsigned ? half.shr_u : half.shr_s)(value, m.i32.const(8));
  if (even.every(weight => weight === 0)) return finish(mul(right(input), odd));
  if (odd.every(weight => weight === 0)) return finish(mul(left(input), even));
  // If widening originally used a tee, evaluate it in the first term and
  // read its saved value in the second term.
  const reuse = m.local.get(source.index, b.v128);
  return finish(half.add(mul(left(input), even), mul(right(reuse), odd)));
}

/** Fuse the two conventional signed halfword dot products into byte pairs.
 * Coefficients below 128 also guarantee that signed adjacent products fit. */
export function fuseNarrowByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups = true): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
  if (!low || !high) return expr;
  const samples = sourcePair(low.left, high.left);
  if (!samples) return expr;
  const coefficients = weightConstants(m, low.right, high.right);
  const weights = coefficients ? { value: m.v128.const(coefficients), unsigned: true } :
    sourcePair(low.right, high.right);
  if (!weights || !boundedWeights(m, weights.value, local, lookups)) return expr;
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

export function widenRelaxedByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups = true): number {
  const sum = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (sum.op !== b.ExtAddPairwiseSVecI16x8ToI32x4) return expr;
  const dot = b.getExpressionInfo(sum.value) as b.BinaryInfo;
  if (dot.id !== b.BinaryId || dot.op !== b.RelaxedDotI8x16I7x16SToVecI16x8 ||
      !boundedWeights(m, dot.right, local, lookups)) return expr;
  // The i32 dot instruction includes the same adjacent i16 reduction.
  return relaxedByteDotAdd(m, dot.left, dot.right, m.i32x4.splat(m.i32.const(0)));
}

/** Use the accumulator operand when the dot has one defined integer result. */
export function accumulateRelaxedByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups = true): number {
  const add = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (add.op !== b.AddVecI32x4) return expr;
  for (const [operand, acc, accFirst] of [[add.left, add.right, false], [add.right, add.left, true]] as const) {
    const dot = b.getExpressionInfo(operand) as b.SIMDTernaryInfo;
    if (dot.id !== b.SIMDTernaryId || dot.op !== b.RelaxedDotI8x16I7x16AddSToVecI32x4 ||
        integerSplat(m, dot.c, 32) !== 0 || !boundedWeights(m, dot.b, local, lookups)) continue;
    if (accFirst) {
      const read = b.getExpressionInfo(acc) as b.LocalGetInfo;
      if (read.id !== b.LocalGetId || mayWriteLocal(m, operand, read.index)) continue;
    }
    return relaxedByteDotAdd(m, dot.a, dot.b, acc);
  }
  return expr;
}

class IndependentDotInputs extends ExpressionRewriter {
  independent = true;
  constructor(m: b.Module, private readonly accumulator: number) { super(m); }

  check(expr: number): boolean {
    this.visit(expr);
    return this.independent;
  }

  protected visit(expr: number): number {
    if (!expr || !this.independent) return expr;
    const id = b.getExpressionId(expr);
    // A transfer out of the loop could bypass the final merge.
    if (!vectorLoopExpressions.has(id) || id === b.BreakId || id === b.SwitchId || id === b.ReturnId) {
      this.independent = false;
      return expr;
    }
    if (id === b.LocalGetId || id === b.LocalSetId) {
      const access = b.getExpressionInfo(expr) as b.LocalGetInfo | b.LocalSetInfo;
      if (access.index === this.accumulator) {
        this.independent = false;
        return expr;
      }
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number { return expr; }
}

/** Keep two dot recurrences independent until the loop exits. */
export function splitByteDotLoop(m: b.Module, func: number, expr: number, local?: BoundedLocal): number {
  const node = (id: number, expr: number) => expr !== 0 && b.getExpressionId(expr) === id;
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (!node(b.IfId, loop.body)) return expr;
  const guard = b.getExpressionInfo(loop.body) as b.IfInfo;
  if (guard.ifFalse || !node(b.BlockId, guard.ifTrue)) return expr;
  const body = b.getExpressionInfo(guard.ifTrue) as b.BlockInfo;
  const back = body.children.at(-1) ?? 0;
  if (!node(b.BreakId, back)) return expr;
  const branch = b.getExpressionInfo(back) as b.BreakInfo;
  if (branch.name !== loop.name || branch.condition || branch.value) return expr;

  const steps = body.children.slice(0, -1);
  const first = steps[0];
  if (!node(b.LocalSetId, first)) return expr;
  const write = b.getExpressionInfo(first) as b.LocalSetInfo;
  if (write.isTee) return expr;
  const dot = (value: number) => {
    if (!node(b.SIMDTernaryId, value)) return;
    const info = b.getExpressionInfo(value) as b.SIMDTernaryInfo;
    return info.op === b.RelaxedDotI8x16I7x16AddSToVecI32x4 ? info : undefined;
  };
  const outer = dot(write.value);
  const inner = outer && dot(outer.c);
  if (!inner || !outer || !node(b.LocalGetId, inner.c) ||
      (b.getExpressionInfo(inner.c) as b.LocalGetInfo).index !== write.index ||
      !boundedWeights(m, inner.b, local) || !boundedWeights(m, outer.b, local)) return expr;
  const effects = new IndependentDotInputs(m, write.index);
  if (![guard.condition, outer.a, outer.b, inner.a, inner.b, ...steps.slice(1)].every(value => effects.check(value)))
    return expr;

  const accum = (i: number) => m.local.get(i, b.v128);
  const other = raw._BinaryenFunctionAddVar(func, b.v128);
  // Keep outer operand evaluation first, including loads and local tees.
  // Only the two modular i32 additions change association.
  const next = m.block(body.name, [
    m.local.set(other, relaxedByteDotAdd(m, outer.a, outer.b, accum(other))),
    m.local.set(write.index, relaxedByteDotAdd(m, inner.a, inner.b, accum(write.index))),
    ...steps.slice(1), back,
  ]);
  return m.block(null, [
    m.local.set(other, m.i32x4.splat(m.i32.const(0))),
    m.loop(loop.name, m.if(guard.condition, next)),
    m.local.set(write.index, m.i32x4.add(accum(write.index), accum(other))),
  ]);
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
