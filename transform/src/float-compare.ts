import b from "assemblyscript/binaryen";
import { immutableConstantInput } from "./integer-splat.js";
import { ExpressionRewriter } from "./visitor.js";
import { bitsFromRank, dyadic, infinity, signedDyadic, signedRank, signBit, type Format } from "./float-bits.js";
import { emitIntegerFloatComparison, emitIntegerFloatIntersection, emitIntegerOperandComparison, readIntegerConversion, type IntegerFloatComparisonMode } from "./int-float-compare.js";

const families = [
  { width: 32, fraction: 23, bias: 127, vector: false, sqrt: b.SqrtFloat32, abs: b.AbsFloat32,
    rounds: [b.FloorFloat32, b.CeilFloat32, b.TruncFloat32, b.NearestFloat32],
    add: b.AddFloat32, sub: b.SubFloat32, mul: b.MulFloat32, div: b.DivFloat32,
    comparisons: [b.LtFloat32, b.LeFloat32, b.GtFloat32, b.GeFloat32, b.EqFloat32, b.NeFloat32] },
  { width: 64, fraction: 52, bias: 1023, vector: false, sqrt: b.SqrtFloat64, abs: b.AbsFloat64,
    rounds: [b.FloorFloat64, b.CeilFloat64, b.TruncFloat64, b.NearestFloat64],
    add: b.AddFloat64, sub: b.SubFloat64, mul: b.MulFloat64, div: b.DivFloat64,
    comparisons: [b.LtFloat64, b.LeFloat64, b.GtFloat64, b.GeFloat64, b.EqFloat64, b.NeFloat64] },
  { width: 32, fraction: 23, bias: 127, vector: true, sqrt: b.SqrtVecF32x4, abs: b.AbsVecF32x4,
    rounds: [b.FloorVecF32x4, b.CeilVecF32x4, b.TruncVecF32x4, b.NearestVecF32x4],
    add: b.AddVecF32x4, sub: b.SubVecF32x4, mul: b.MulVecF32x4, div: b.DivVecF32x4, splat: b.SplatVecF32x4,
    comparisons: [b.LtVecF32x4, b.LeVecF32x4, b.GtVecF32x4, b.GeVecF32x4, b.EqVecF32x4, b.NeVecF32x4] },
  { width: 64, fraction: 52, bias: 1023, vector: true, sqrt: b.SqrtVecF64x2, abs: b.AbsVecF64x2,
    rounds: [b.FloorVecF64x2, b.CeilVecF64x2, b.TruncVecF64x2, b.NearestVecF64x2],
    add: b.AddVecF64x2, sub: b.SubVecF64x2, mul: b.MulVecF64x2, div: b.DivVecF64x2, splat: b.SplatVecF64x2,
    comparisons: [b.LtVecF64x2, b.LeVecF64x2, b.GtVecF64x2, b.GeVecF64x2, b.EqVecF64x2, b.NeVecF64x2] },
] as const;
type Family = typeof families[number];
type Arithmetic = "add" | "multiply" | "divide";
const comparisons = new Map<number, { family: Family; predicate: number }>(
  families.flatMap(family => family.comparisons.map((op, predicate) => [op, { family, predicate }] as const)),
);
const reversed = [2, 3, 0, 1, 4, 5];

export function isOrderedFloatComparison(op: number): boolean {
  const comparison = comparisons.get(op);
  return comparison !== undefined && comparison.predicate < 4;
}

/** Classify raw IEEE NaN bits while evaluating the vector producer once. */
export function lowerNaNMask(m: b.Module, expr: number, func: number, mode: "1" | "2"): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const forward = op === b.GtUVecI32x4 || op === b.GtSVecI32x4 || op === b.GtSVecI64x2 ||
    op === b.LeUVecI32x4 || op === b.LeSVecI32x4 || op === b.LeSVecI64x2;
  const reverse = op === b.LtUVecI32x4 || op === b.LtSVecI32x4 || op === b.LtSVecI64x2 ||
    op === b.GeUVecI32x4 || op === b.GeSVecI32x4 || op === b.GeSVecI64x2;
  if (!forward && !reverse) return expr;
  const wide = op === b.GtSVecI64x2 || op === b.LtSVecI64x2 || op === b.LeSVecI64x2 || op === b.GeSVecI64x2;
  const invert = op === b.LeUVecI32x4 || op === b.LeSVecI32x4 || op === b.LeSVecI64x2 ||
    op === b.GeUVecI32x4 || op === b.GeSVecI32x4 || op === b.GeSVecI64x2;
  const family = wide ? families[3] : families[2];
  const bound = forward ? right : left;
  const magnitude = forward ? left : right;
  if (b.getExpressionId(magnitude) !== b.BinaryId) return expr;
  const mask = b.getExpressionInfo(magnitude) as b.BinaryInfo;
  if (mask.op !== b.AndVec128) return expr;
  function broadcast(at: number, value: bigint): boolean {
    const ref = immutableConstantInput(m, at);
    const id = b.getExpressionId(ref);
    if (id === b.ConstId) return constantBits(m, ref, family)?.every(bits => bits === value) === true;
    if (id !== b.UnaryId) return false;
    const splat = b.getExpressionInfo(ref) as b.UnaryInfo;
    if (splat.op !== (family.width === 32 ? b.SplatVecI32x4 : b.SplatVecI64x2)) return false;
    const scalar = immutableConstantInput(m, splat.value);
    if (b.getExpressionId(scalar) !== b.ConstId) return false;
    return BigInt.asUintN(family.width, BigInt((b.getExpressionInfo(scalar) as b.ConstInfo).value as number | bigint)) === value;
  }
  if (!broadcast(bound, infinity(family))) return expr;
  const signless = signBit(family) - 1n;
  const input = broadcast(mask.right, signless) ? mask.left : broadcast(mask.left, signless) ? mask.right : 0;
  if (!input) return expr;
  if (mode === "1") {
    switch (op) {
      case b.GtUVecI32x4: return m.i32x4.gt_s(left, right);
      case b.LtUVecI32x4: return m.i32x4.lt_s(left, right);
      case b.LeUVecI32x4: return m.i32x4.le_s(left, right);
      case b.GeUVecI32x4: return m.i32x4.ge_s(left, right);
      default: return expr;
    }
  }
  const lanes = wide ? m.f64x2 : m.f32x4;
  const compare = invert ? lanes.eq : lanes.ne;
  if (b.getExpressionId(input) === b.LocalGetId) return compare(input, m.copyExpression(input));
  if (!func) return expr;
  const slot = raw._BinaryenFunctionAddVar(func, b.v128);
  return compare(m.local.tee(slot, input, b.v128), m.local.get(slot, b.v128));
}

const nearestRound = 3;
const wholeFloatRounds = [Math.floor, Math.ceil, Math.trunc, (value: number) => {
  if (!Number.isFinite(value)) return value;
  const magnitude = Math.abs(value);
  const floor = Math.floor(magnitude);
  // The difference is exact for a nonnegative input. Subtracting the
  // floor of a negative input can round a value just below a half tie.
  const rest = magnitude - floor;
  const nearest = rest > 0.5 || (rest === 0.5 && floor % 2 === 1) ? floor + 1 : floor;
  return value < 0 ? -nearest : nearest;
}];
const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenUnary(module: number, op: number, value: number): number;
  _BinaryenBlockSetChildAt(block: number, index: number, child: number): void;
  _BinaryenExpressionGetSideEffects(expr: number, module: number): number;
  SideEffects: { ReadsLocal: number };
};

/** The lowest input whose rounded result crosses the threshold.
 * Ranks are signed magnitudes with both zeros at rank zero. At either
 * overflow boundary, decoding the infinity rank gives the hypothetical
 * next finite value used to compute the rounding midpoint. */
function firstArithmeticTrue(format: Format, threshold: bigint, constant: bigint, arithmetic: Arithmetic, strict: boolean): bigint {
  const inf = infinity(format), sign = signBit(format);
  const rank = signedRank(threshold, sign);
  if (strict && rank === inf) return inf + 1n;
  const upper = strict ? rank + 1n : rank;
  if (upper === -inf) return -inf;
  const a = signedDyadic(upper - 1n, format), c = signedDyadic(upper, format);
  const operand = signedDyadic(signedRank(constant, sign), format);
  const exponent = Math.min(a.exponent, c.exponent);
  const sum = (a.mantissa << BigInt(a.exponent - exponent)) + (c.mantissa << BigInt(c.exponent - exponent));
  let boundary = sum, boundaryExponent = exponent - 1;
  if (arithmetic === "divide") {
    boundary *= operand.mantissa;
    boundaryExponent += operand.exponent;
  } else if (arithmetic === "add") {
    const common = Math.min(boundaryExponent, operand.exponent);
    boundary = (boundary << BigInt(boundaryExponent - common)) -
      (operand.mantissa << BigInt(operand.exponent - common));
    boundaryExponent = common;
  }
  const inclusive = (upper & 1n) === 0n;
  let low = -inf + 1n, high = inf;
  while (low < high) {
    const middle = (low + high) >> 1n;
    const input = signedDyadic(middle, format);
    if (arithmetic === "multiply") {
      input.mantissa *= operand.mantissa;
      input.exponent += operand.exponent;
    }
    const common = Math.min(input.exponent, boundaryExponent);
    const x = input.mantissa << BigInt(input.exponent - common);
    const edge = boundary << BigInt(boundaryExponent - common);
    if (x > edge || (x === edge && inclusive)) high = middle;
    else low = middle + 1n;
  }
  return low;
}

/** The largest input for which the ordered greater-than test is false.
 * Round-to-nearest crosses at the exact midpoint between adjacent roots.
 * Squaring that dyadic midpoint preserves the distinction between a
 * tie and the nearest representable input on either side of it. */
function lastFalse(format: Format, bits: bigint, strict: boolean): bigint {
  const sign = signBit(format), inf = infinity(format), magnitude = bits & (sign - 1n);
  if (magnitude > inf) return inf;
  if ((bits >= sign && magnitude !== 0n) || (!strict && magnitude === 0n)) return sign | 1n;
  if (magnitude === inf) return strict ? inf : inf - 1n;
  if (strict && magnitude === inf - 1n) return inf - 1n;
  const boundary = strict ? magnitude + 1n : magnitude;
  const a = dyadic(boundary - 1n, format), c = dyadic(boundary, format);
  const exponent = Math.min(a.exponent, c.exponent);
  const sum = (a.mantissa << BigInt(a.exponent - exponent)) + (c.mantissa << BigInt(c.exponent - exponent));
  const square = sum * sum, squareExponent = 2 * (exponent - 1);
  const tieRoundsUp = (boundary & 1n) === 0n;
  let low = 0n, high = inf;
  while (low < high) {
    const middle = (low + high) >> 1n;
    const input = dyadic(middle, format);
    const common = Math.min(input.exponent, squareExponent);
    const x = input.mantissa << BigInt(input.exponent - common);
    const edge = square << BigInt(squareExponent - common);
    if (x > edge || (x === edge && tieRoundsUp)) high = middle;
    else low = middle + 1n;
  }
  return low - 1n;
}

function constantBits(m: b.Module, expr: number, family: Family): bigint[] | undefined {
  let node = b.getExpressionInfo(immutableConstantInput(m, expr));
  const splat = family.vector && node.id === b.UnaryId && (node as b.UnaryInfo).op === family.splat;
  if (splat) node = b.getExpressionInfo(immutableConstantInput(m, (node as b.UnaryInfo).value));
  if (node.id !== b.ConstId) return;
  const { value } = node as b.ConstInfo;
  if (family.vector && !splat) {
    if (!Array.isArray(value)) return;
    const view = new DataView(Uint8Array.from(value).buffer);
    return family.width === 32 ? [0, 4, 8, 12].map(i => BigInt(view.getUint32(i, true))) :
      [0, 8].map(i => view.getBigUint64(i, true));
  }
  if (typeof value !== "number") return;
  const view = new DataView(new ArrayBuffer(8));
  if (family.width === 32) view.setFloat32(0, value, true);
  else view.setFloat64(0, value, true);
  const bits = family.width === 32 ? BigInt(view.getUint32(0, true)) : view.getBigUint64(0, true);
  return Array(splat ? 128 / family.width : 1).fill(bits);
}

function literal(m: b.Module, family: Family, bits: readonly bigint[]): number {
  const bytes = new Uint8Array(family.vector ? 16 : family.width / 8);
  const view = new DataView(bytes.buffer);
  for (const [i, value] of bits.entries()) {
    if (family.width === 32) view.setUint32(i * 4, Number(value), true);
    else view.setBigUint64(i * 8, value, true);
  }
  return family.vector ? m.v128.const([...bytes]) : family.width === 32 ?
    m.f32.const(view.getFloat32(0, true)) : m.f64.const(view.getFloat64(0, true));
}

/** All four rounding operations are monotone on non-NaN inputs. Their
 * integer results are representable in the input width, so no second
 * rounding to binary32 is needed. Search the ordered encodings. */
function firstRoundedTrue(format: Format, threshold: bigint, operation: number, strict: boolean): bigint {
  const sign = signBit(format), inf = infinity(format);
  const view = new DataView(new ArrayBuffer(8));
  const read = format.width === 32 ? (bits: bigint) => {
    view.setUint32(0, Number(bits), true);
    return view.getFloat32(0, true);
  } : (bits: bigint) => {
    view.setBigUint64(0, bits, true);
    return view.getFloat64(0, true);
  };
  const bound = read(threshold);
  const round = wholeFloatRounds[operation];
  let low = -inf, high = inf + 1n;
  while (low < high) {
    const middle = (low + high) >> 1n;
    const value = round(read(bitsFromRank(middle, sign)));
    if (strict ? value > bound : value >= bound) high = middle;
    else low = middle + 1n;
  }
  return low;
}

function rangeComparison(m: b.Module, ref: number) {
  if (!ref || b.getExpressionId(ref) !== b.BinaryId) return;
  const { op, left, right } = b.getExpressionInfo(ref) as b.BinaryInfo;
  const match = comparisons.get(op);
  if (!match || match.predicate >= 4) return;
  const { family } = match;
  const rightBound = constantBits(m, right, family);
  const bound = rightBound ?? constantBits(m, left, family);
  if (!bound) return;
  const predicate = rightBound ? match.predicate : reversed[match.predicate];
  return { family, input: rightBound ? left : right, bound, lower: predicate >= 2, strict: predicate === 0 || predicate === 2 };
}

function sharedRangeInput(first: number, second: number): boolean {
  // Only the first predicate may evaluate an input or write its local.
  const id = b.getExpressionId(first);
  if (b.getExpressionId(second) !== b.LocalGetId || (id !== b.LocalGetId && id !== b.LocalSetId)) return false;
  const other = b.getExpressionInfo(second) as b.LocalGetInfo;
  const value = b.getExpressionInfo(first) as b.LocalGetInfo | b.LocalSetInfo;
  return (value.id === b.LocalGetId || (value as b.LocalSetInfo).isTee) && value.index === other.index;
}

type RangeBound = NonNullable<ReturnType<typeof rangeComparison>>;

function lowerFloatRange(m: b.Module, expr: number, func: number, scalarOnly: boolean): number {
  const node = b.getExpressionInfo(expr);
  let first: number, second: number;
  if (node.id === b.BinaryId) {
    const { op, left, right } = node as b.BinaryInfo;
    if (op !== b.AndInt32 && (scalarOnly || op !== b.AndVec128)) return expr;
    first = left;
    second = right;
  } else if (node.id === b.IfId || node.id === b.SelectId) {
    const { condition, ifTrue, ifFalse } = node as b.IfInfo | b.SelectInfo;
    if (!ifFalse) return expr;
    const fallbackId = b.getExpressionId(ifFalse);
    if (node.id === b.IfId && fallbackId === b.LocalGetId && b.getExpressionId(condition) === b.LocalSetId) {
      const write = b.getExpressionInfo(condition) as b.LocalSetInfo;
      const get = b.getExpressionInfo(ifFalse) as b.LocalGetInfo;
      if (write.isTee && write.index === get.index) {
        const a = rangeComparison(m, write.value), c = rangeComparison(m, ifTrue);
        if (!a || !c || !sharedRangeInput(a.input, c.input)) return expr;
        if (func && new FlagRead(m, write.index, ifFalse).isExclusive(b.getFunctionInfo(func).body))
          return emitFloatRange(m, a, c, a.input) ?? expr;
        const range = emitFloatRange(m, a, c, c.input);
        // Keep both the input evaluation and the write until ordinary
        // local cleanup can establish that the flag is dead.
        return range === undefined ? expr : m.block(null, [m.drop(condition), range], b.i32);
      }
    }
    if (fallbackId !== b.ConstId || (b.getExpressionInfo(ifFalse) as b.ConstInfo).value !== 0) return expr;
    first = condition;
    second = ifTrue;
  } else return expr;
  const a = rangeComparison(m, first), c = rangeComparison(m, second);
  if (!a || !c || !sharedRangeInput(a.input, c.input)) return expr;
  // select evaluates its value arms before its condition. A tee inside
  // the condition therefore cannot supply the value arm's local read.
  if (node.id === b.SelectId && b.getExpressionId(a.input) !== b.LocalGetId) return expr;
  return emitFloatRange(m, a, c, a.input) ?? expr;
}

function emitFloatRange(m: b.Module, a: RangeBound, c: RangeBound, value: number): number | undefined {
  if (a.family !== c.family || a.lower === c.lower) return;
  const { family } = a;
  const lo = a.lower ? a : c, hi = a.lower ? c : a;
  const sign = signBit(family), inf = infinity(family);
  const lanes = lo.bound.map((value, lane) => {
    const min = signedRank(value, sign), max = signedRank(hi.bound[lane], sign);
    if (min < -inf || min > inf || max < -inf || max > inf) return;
    const start = min + (lo.strict ? 1n : 0n), end = max - (hi.strict ? 1n : 0n);
    if (start > end) return;
    return { start, end };
  });
  if (!lanes.every(lane => lane !== undefined)) return;

  // Ordered IEEE bits are contiguous inside either sign. Symmetric
  // intervals can instead ignore the sign, including both signed zeros.
  const symmetric = lanes.every(({ start, end }) => -start === end);
  if (!symmetric && !lanes.every(({ start, end }) => start > 0n || end < 0n)) return;
  const imm = (bits: readonly bigint[]) => family.vector ? literal(m, family, bits) :
    family.width === 32 ? m.i32.const(Number(BigInt.asIntN(32, bits[0]))) : m.i64.const(BigInt.asIntN(64, bits[0]));
  const input = family.vector ? value :
    family.width === 32 ? m.i32.reinterpret(value) : m.i64.reinterpret(value);
  if (symmetric) {
    const mask = imm(lanes.map(() => sign - 1n));
    const magnitude = family.vector ? m.v128.and(input, mask) :
      family.width === 32 ? m.i32.and(input, mask) : m.i64.and(input, mask);
    const bound = imm(lanes.map(({ end }) => family.vector ? end + 1n : end));
    if (family.vector) return family.width === 32 ? m.i32x4.lt_s(magnitude, bound) : m.i64x2.lt_s(magnitude, bound);
    return family.width === 32 ? m.i32.le_u(magnitude, bound) : m.i64.le_u(magnitude, bound);
  }

  const startBits = lanes.map(({ start, end }) => start > 0n ? start : sign | -end);
  const widths = lanes.map(({ start, end }) => end - start);
  if (family.vector) {
    const integer = family.width === 32 ? m.i32x4 : m.i64x2;
    // Fold the sign bias into the constants so a strict signed compare
    // works directly on both x86 and ARM, including i64x2.
    const delta = integer.sub(input, imm(startBits.map(value => value ^ sign)));
    return integer.lt_s(delta, imm(widths.map(width => (width + 1n) ^ sign)));
  }
  const integer = family.width === 32 ? m.i32 : m.i64;
  const delta = integer.sub(input, imm(startBits));
  return integer.le_u(delta, imm(widths));
}

const rangeStatementNodes = new Set([
  b.ConstId, b.LocalGetId, b.LocalSetId, b.GlobalGetId, b.LoadId, b.StoreId, b.SIMDLoadId,
  b.UnaryId, b.BinaryId, b.SelectId, b.IfId, b.SIMDTernaryId,
]);

const flagReadNodes = new Set([
  ...rangeStatementNodes, b.BlockId, b.LoopId, b.BreakId, b.SwitchId, b.CallId, b.CallIndirectId,
  b.DropId, b.ReturnId, b.GlobalSetId, b.SIMDShiftId, b.SIMDShuffleId, b.SIMDExtractId, b.SIMDReplaceId,
]);

class FlagRead extends ExpressionRewriter {
  private count = 0;
  private otherRead = false;

  constructor(module: b.Module, private readonly flag: number, private readonly allowed: number) {
    super(module);
  }

  isExclusive(body: number): boolean {
    this.visit(body);
    return this.count === 1 && !this.otherRead;
  }

  protected rewrite(expr: number): number {
    return expr;
  }

  protected visit(expr: number): number {
    if (!expr || this.otherRead) return expr;
    if (!flagReadNodes.has(b.getExpressionId(expr))) {
      this.otherRead = !!(raw._BinaryenExpressionGetSideEffects(expr, this.module.ptr) & raw.SideEffects.ReadsLocal);
      return expr;
    }
    if (b.getExpressionId(expr) === b.LocalGetId && (b.getExpressionInfo(expr) as b.LocalGetInfo).index === this.flag) {
      this.count++;
      this.otherRead = expr !== this.allowed;
    }
    return super.visit(expr);
  }
}

/** AssemblyScript can store the first && test in a local and use the
 * same local as both the condition and the false arm of a select. */
class LocalRangeSelects extends ExpressionRewriter {
  private writesLocal = false;
  private applying = false;
  rewrites = 0;

  constructor(module: b.Module, private readonly bound: RangeBound, private readonly flag: number,
    private readonly input: number) {
    super(module);
  }

  lower(expr: number): number {
    this.visit(expr);
    if (this.writesLocal) return expr;
    this.applying = true;
    return this.visit(expr);
  }

  protected visit(expr: number): number {
    if (!expr || this.writesLocal) return expr;
    if (!this.applying && !rangeStatementNodes.has(b.getExpressionId(expr))) {
      this.writesLocal = true;
      return expr;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    if (this.applying) {
      const id = b.getExpressionId(expr);
      if (id !== b.SelectId && id !== b.IfId) return expr;
      const { condition, ifTrue, ifFalse } = b.getExpressionInfo(expr) as b.SelectInfo | b.IfInfo;
      if (!ifFalse) return expr;
      const flagGet = (ref: number) => {
        const get = b.getExpressionInfo(ref) as b.LocalGetInfo;
        return get.id === b.LocalGetId && get.index === this.flag;
      };
      if (!flagGet(condition) || !flagGet(ifFalse)) return expr;
      const upper = rangeComparison(this.module, ifTrue);
      if (!upper || !sharedRangeInput(this.bound.input, upper.input)) return expr;
      const range = emitFloatRange(this.module, this.bound, upper, upper.input);
      if (range === undefined) return expr;
      this.rewrites++;
      return range;
    }
    if (b.getExpressionId(expr) === b.LocalSetId) {
      const { index } = b.getExpressionInfo(expr) as b.LocalSetInfo;
      this.writesLocal ||= index === this.flag || index === this.input;
    }
    return expr;
  }
}

/** NaNs remain unordered in the replacement comparison. */
function nonnegative(expr: number, family: Family, depth = 5): boolean {
  if (depth === 0) return false;
  const node = b.getExpressionInfo(expr);
  if (node.id === b.UnaryId) {
    const { op } = node as b.UnaryInfo;
    return op === family.sqrt || op === family.abs;
  }
  if (node.id !== b.BinaryId) return false;
  const { op, left, right } = node as b.BinaryInfo;
  if (op === family.add) return nonnegative(left, family, depth - 1) && nonnegative(right, family, depth - 1);
  if (op !== family.mul) return false;
  const a = b.getExpressionInfo(left), c = b.getExpressionInfo(right);
  // A tee is evaluated before the right operand reads the saved value.
  return c.id === b.LocalGetId &&
    (a.id === b.LocalGetId || (a.id === b.LocalSetId && (a as b.LocalSetInfo).isTee)) &&
    (a as b.LocalGetInfo | b.LocalSetInfo).index === (c as b.LocalGetInfo).index;
}

export class FloatComparisons extends ExpressionRewriter {
  private readonly bounds = new Map<string, bigint>();
  private readonly arithmeticBounds = new Map<string, bigint>();
  private readonly roundingBounds = new Map<string, bigint>();
  rewrites = 0;

  constructor(module: b.Module, private readonly options: {
    squareRoots?: boolean;
    vectorRootsOnly?: boolean;
    divisions?: boolean;
    vectorDivisionsOnly?: boolean;
    affine?: boolean;
    vectorAffineOnly?: boolean;
    ranges?: boolean | "scalar";
    rounding?: boolean | "directed";
    vectorRoundingOnly?: boolean;
    integerConversions?: IntegerFloatComparisonMode;
    integerIntervalPairs?: IntegerFloatComparisonMode;
    integerOperandPairs?: boolean;
  } = {}) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    if (id === b.BlockId && this.options.ranges) {
      this.rewrites += this.lowerRangeBlock(expr);
      return expr;
    }
    if (id !== b.BinaryId && (!this.options.ranges || (id !== b.IfId && id !== b.SelectId))) return expr;
    const result = this.lower(expr, this.currentFunction);
    if (result !== expr) this.rewrites++;
    return result;
  }

  lowerRangeBlock(block: number): number {
    let rewrites = 0;
    const { children } = b.getExpressionInfo(block) as b.BlockInfo;
    for (let i = 1; i < children.length; i++) {
      const write = b.getExpressionInfo(children[i - 1]) as b.LocalSetInfo;
      if (write.id !== b.LocalSetId || write.isTee) continue;
      const bound = rangeComparison(this.module, write.value);
      if (!bound || bound.family.vector) continue;
      const value = b.getExpressionInfo(bound.input);
      if (value.id !== b.LocalGetId && !(value.id === b.LocalSetId && (value as b.LocalSetInfo).isTee)) continue;
      const { index } = value as b.LocalGetInfo | b.LocalSetInfo;
      const selects = new LocalRangeSelects(this.module, bound, write.index, index);
      const child = selects.lower(children[i]);
      if (selects.rewrites) {
        children[i] = child;
        raw._BinaryenBlockSetChildAt(block, i, child);
        rewrites += selects.rewrites;
      }
    }
    return rewrites;
  }

  private cutoff(family: Family, constants: readonly bigint[], strict: boolean, less: boolean): number {
    const bits = constants.map(value => {
      if (less && (value & (signBit(family) - 1n)) > infinity(family)) return signBit(family) | 1n;
      const key = `${family.width}:${value}:${strict}`;
      let limit = this.bounds.get(key);
      if (limit === undefined) {
        limit = lastFalse(family, value, strict);
        this.bounds.set(key, limit);
      }
      return limit;
    });
    return literal(this.module, family, bits);
  }

  private arithmeticCutoff(family: Family, thresholds: readonly bigint[], constants: readonly bigint[], arithmetic: Arithmetic,
    strict: boolean, less: boolean): bigint[] {
    const inf = infinity(family), sign = signBit(family);
    const nan = inf | (1n << BigInt(family.fraction - 1));
    return thresholds.map((threshold, lane) => {
      if ((threshold & (sign - 1n)) > inf) return nan;
      const constant = constants[lane];
      const key = `${family.width}:${arithmetic}:${threshold}:${constant}:${strict}`;
      let first = this.arithmeticBounds.get(key);
      if (first === undefined) {
        first = firstArithmeticTrue(family, threshold, constant, arithmetic, strict);
        this.arithmeticBounds.set(key, first);
      }
      const rank = less ? first - 1n : first;
      if (rank < -inf || rank > inf) return nan;
      return bitsFromRank(rank, sign);
    });
  }

  private lowerRounding(pair: b.BinaryInfo, family: Family, comparison: number, func: number): number | undefined {
    const readRound = (ref: number) => {
      const node = b.getExpressionInfo(ref) as b.UnaryInfo;
      if (node.id !== b.UnaryId) return;
      const operation = (family.rounds as readonly number[]).indexOf(node.op);
      if (operation < 0 || (operation === nearestRound && this.options.rounding === "directed")) return;
      return { operation, input: node.value };
    };
    const left = readRound(pair.left);
    const rounding = left ?? readRound(pair.right);
    if (!rounding) return;
    const constants = constantBits(this.module, left ? pair.right : pair.left, family);
    if (!constants) return;
    const sign = signBit(family), inf = infinity(family);
    const nan = inf | (1n << BigInt(family.fraction - 1));
    const { operation, input } = rounding;
    const cutoff = (strict: boolean, less: boolean) => literal(this.module, family, constants.map(value => {
      if ((value & (sign - 1n)) > inf) return nan;
      const key = `${family.width}:${operation}:${value}:${strict}`;
      let first = this.roundingBounds.get(key);
      if (first === undefined) {
        first = firstRoundedTrue(family, value, operation, strict);
        this.roundingBounds.set(key, first);
      }
      const rank = less ? first - 1n : first;
      return rank < -inf || rank > inf ? nan : bitsFromRank(rank, sign);
    }));
    return this.emitOrdered(family, left ? comparison : reversed[comparison], input, func, cutoff);
  }

  private emitOrdered(family: Family, predicate: number, input: number, func: number,
    cutoff: (strict: boolean, less: boolean) => number): number {
    const m = this.module;
    const ops = family.vector ? family.width === 32 ? m.f32x4 : m.f64x2 : family.width === 32 ? m.f32 : m.f64;
    if (predicate < 2) return ops.le(input, cutoff(predicate === 1, true));
    if (predicate < 4) return ops.ge(input, cutoff(predicate === 2, false));
    const type = family.vector ? b.v128 : family.width === 32 ? b.f32 : b.f64;
    const direct = b.getExpressionId(input) === b.LocalGetId;
    const slot = direct ? (b.getExpressionInfo(input) as b.LocalGetInfo).index : raw._BinaryenFunctionAddVar(func, type);
    const first = direct ? input : m.local.tee(slot, input, type);
    const second = m.local.get(slot, type);
    const join = family.vector ? m.v128.and : m.i32.and;
    const equal = join(ops.ge(first, cutoff(false, false)), ops.le(second, cutoff(true, true)));
    if (predicate === 4) return equal;
    return family.vector ? m.v128.not(equal) : m.i32.eqz(equal);
  }

  private lowerArithmetic(pair: b.BinaryInfo, family: Family, comparison: number, func: number,
    divisions: boolean, affine: boolean): number | undefined {
    const m = this.module;
    const operation = (info: b.ExpressionInfo): Arithmetic | undefined => {
      if (info.id !== b.BinaryId) return;
      const { op } = info as b.BinaryInfo;
      if (divisions && op === family.div) return "divide";
      if (!affine) return;
      if (op === family.mul) return "multiply";
      if (op === family.add || op === family.sub) return "add";
      return;
    };
    const left = b.getExpressionInfo(pair.left);
    const reversedOperands = !operation(left);
    const node = (reversedOperands ? b.getExpressionInfo(pair.right) : left) as b.BinaryInfo;
    const arithmetic = operation(node);
    if (!arithmetic) return;
    const rightConstant = constantBits(m, node.right, family);
    const constants = rightConstant ?? (arithmetic !== "divide" ? constantBits(m, node.left, family) : undefined);
    if (!constants) return;
    const sign = signBit(family), inf = infinity(family);
    if (constants.some(value => {
      const magnitude = value & (sign - 1n);
      return magnitude >= inf || (arithmetic !== "add" && magnitude === 0n);
    })) return;
    const thresholds = constantBits(m, reversedOperands ? pair.left : pair.right, family);
    if (!thresholds) return;
    const ops = family.vector ? family.width === 32 ? m.f32x4 : m.f64x2 : family.width === 32 ? m.f32 : m.f64;
    const predicate = reversedOperands ? reversed[comparison] : comparison;
    let input = rightConstant ? node.left : node.right;
    const negative = arithmetic === "add" ?
      constants.map(() => node.op === family.sub && !rightConstant ? sign : 0n) : constants.map(value => value & sign);
    const signedConstants = arithmetic === "add" ?
      constants.map(value => node.op === family.sub && rightConstant ? value ^ sign : value) :
      constants.map(value => value & (sign - 1n));
    const allNegative = negative.every(value => value === sign);
    // A homogeneous sign reversal can move through the comparison. That
    // leaves the input available for another round of boundary propagation.
    if (allNegative && affine && predicate < 4) {
      const less = predicate < 2;
      const bits = this.arithmeticCutoff(family, thresholds, signedConstants, arithmetic, predicate === 1 || predicate === 2, less)
        .map(value => value ^ sign);
      return less ? ops.ge(input, literal(m, family, bits)) : ops.le(input, literal(m, family, bits));
    }
    if (allNegative) input = ops.neg(input);
    else if (negative.some(value => value === sign)) input = m.v128.xor(input, literal(m, family, negative));
    const cutoff = (strict: boolean, less: boolean) =>
      literal(m, family, this.arithmeticCutoff(family, thresholds, signedConstants, arithmetic, strict, less));
    return this.emitOrdered(family, predicate, input, func, cutoff);
  }

  lower(expr: number, func: number): number {
    if (this.options.integerIntervalPairs && b.getExpressionId(expr) === b.BinaryId) {
      const range = this.lowerIntegerPair(expr, func, this.options.integerIntervalPairs);
      if (range !== undefined) return range;
    }
    if (this.options.ranges) {
      const range = lowerFloatRange(this.module, expr, func, this.options.ranges === "scalar");
      if (range !== expr || b.getExpressionId(expr) !== b.BinaryId) return range;
    }
    let result = this.lowerOne(expr, func);
    if (result === expr) return result;
    let current = expr;
    // Each rewritten comparison is the next operation's exact predicate.
    const vector = b.getExpressionType(expr) === b.v128;
    if ((this.options.affine && (!this.options.vectorAffineOnly || vector)) ||
        (this.options.rounding && (!this.options.vectorRoundingOnly || vector))) {
      for (let depth = 1; depth < 8 && result !== current && b.getExpressionId(result) === b.BinaryId; depth++) {
        current = result;
        result = this.lowerOne(result, func);
      }
    }
    return this.options.ranges ? lowerFloatRange(this.module, result, func, this.options.ranges === "scalar") : result;
  }

  private lowerIntegerPair(expr: number, func: number, mode: IntegerFloatComparisonMode): number | undefined {
    const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (op !== b.AndInt32 && (op !== b.AndVec128 || mode === "scalar")) return;
    const a = rangeComparison(this.module, left), c = rangeComparison(this.module, right);
    if (!a || !c || a.family !== c.family || !sharedRangeInput(a.input, c.input)) return;
    const save = b.getExpressionInfo(a.input) as b.LocalSetInfo;
    if (save.id !== b.LocalSetId || !save.isTee) return;
    const conversion = readIntegerConversion(save.value, a.family.width);
    if (!conversion || (mode === "no-signed-vector-f32" && a.family.vector && a.family.width === 32 && conversion.signed)) return;
    const bound = ({ bound, lower, strict }: RangeBound) => ({
      values: bound, predicate: lower ? strict ? 2 : 3 : strict ? 0 : 1,
    });
    if (!func) return;
    const m = this.module;
    if (new FlagRead(m, save.index, c.input).isExclusive(b.getFunctionInfo(func).body))
      return emitIntegerFloatIntersection(m, a.family, conversion, bound(a), bound(c));
    // Keep the original local assignment when later reads may observe
    // it. Both the assignment and the range share the original load.
    const type = conversion.vector ? b.v128 : conversion.width === 32 ? b.i32 : b.i64;
    const slot = raw._BinaryenFunctionAddVar(func, type);
    const source = m.local.tee(slot, conversion.input, type);
    const cast = raw._BinaryenUnary(m.ptr, (b.getExpressionInfo(save.value) as b.UnaryInfo).op, source);
    const mask = emitIntegerFloatIntersection(m, a.family, { ...conversion, input: m.local.get(slot, type) }, bound(a), bound(c));
    return m.block(null, [m.local.set(save.index, cast), mask], a.family.vector ? b.v128 : b.i32);
  }

  private lowerOne(expr: number, func: number): number {
    const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
    const match = comparisons.get(pair.op);
    if (!match) return expr;
    const { family } = match;
    if (this.options.integerOperandPairs) {
      const comparison = emitIntegerOperandComparison(this.module, family, pair.left, pair.right, match.predicate);
      if (comparison !== undefined) return comparison;
    }
    if (this.options.integerConversions && (!family.vector || this.options.integerConversions !== "scalar")) {
      const left = readIntegerConversion(pair.left, family.width);
      const conversion = left ?? readIntegerConversion(pair.right, family.width);
      if (conversion && !(this.options.integerConversions === "no-signed-vector-f32" &&
          family.vector && family.width === 32 && conversion.signed)) {
        const constants = constantBits(this.module, left ? pair.right : pair.left, family);
        if (constants)
          return emitIntegerFloatComparison(this.module, family, conversion, constants,
            left ? match.predicate : reversed[match.predicate]);
      }
    }
    if (this.options.rounding && (!this.options.vectorRoundingOnly || family.vector)) {
      const rounding = this.lowerRounding(pair, family, match.predicate, func);
      if (rounding !== undefined) return rounding;
    }
    const divisions = !!this.options.divisions && (!this.options.vectorDivisionsOnly || family.vector);
    const affine = !!this.options.affine && (!this.options.vectorAffineOnly || family.vector);
    if (divisions || affine) {
      const arithmetic = this.lowerArithmetic(pair, family, match.predicate, func, divisions, affine);
      if (arithmetic !== undefined) return arithmetic;
    }
    if (this.options.squareRoots === false || (this.options.vectorRootsOnly && !family.vector)) return expr;
    const rootInput = (ref: number) => {
      const node = b.getExpressionInfo(ref) as b.UnaryInfo;
      return node.id === b.UnaryId && node.op === family.sqrt ? node.value : undefined;
    };
    const left = rootInput(pair.left);
    const input = left ?? rootInput(pair.right);
    if (input === undefined) return expr;
    const constants = constantBits(this.module, left === undefined ? pair.left : pair.right, family);
    if (!constants) return expr;

    const m = this.module;
    const predicate = left === undefined ? reversed[match.predicate] : match.predicate;
    const ops = family.vector ? family.width === 32 ? m.f32x4 : m.f64x2 : family.width === 32 ? m.f32 : m.f64;
    if (predicate === 2 || predicate === 3) return ops.gt(input, this.cutoff(family, constants, predicate === 2, false));
    if (predicate < 2 && nonnegative(input, family))
      return ops.le(input, this.cutoff(family, constants, predicate === 1, true));
    const type = family.vector ? b.v128 : family.width === 32 ? b.f32 : b.f64;
    const direct = b.getExpressionId(input) === b.LocalGetId;
    const slot = direct ? (b.getExpressionInfo(input) as b.LocalGetInfo).index : raw._BinaryenFunctionAddVar(func, type);
    const first = direct ? input : m.local.tee(slot, input, type);
    const second = m.local.get(slot, type);
    const join = family.vector ? m.v128.and : m.i32.and;
    if (predicate < 2) {
      const zero = literal(m, family, constants.map(() => 0n));
      return join(ops.ge(first, zero), ops.le(second, this.cutoff(family, constants, predicate === 1, true)));
    }
    const equal = join(ops.gt(first, this.cutoff(family, constants, false, false)),
      ops.le(second, this.cutoff(family, constants, true, false)));
    if (predicate === 4) return equal;
    return family.vector ? m.v128.not(equal) : m.i32.eqz(equal);
  }
}
