import b from "assemblyscript/binaryen";
import { FloatComparisons, isOrderedFloatComparison } from "./float-compare.js";
import { immutableConstantInput } from "./integer-splat.js";
import type { IntegerFloatComparisonMode } from "./int-float-compare.js";
import { ExpressionRewriter } from "./visitor.js";

type Width = 8 | 16 | 32 | 64;
type Family = { width: Width; vector: boolean; splat?: number };
type Comparison = { family: Family; relation: number; signed: boolean };
type Segment = readonly [first: bigint, last: bigint];
type Span = { start: bigint; length: bigint };

const comparisons = new Map<number, Comparison>();
function register(family: Family, signed: number[], unsigned: number[]) {
  signed.forEach((op, relation) => comparisons.set(op, { family, relation, signed: relation < 4 }));
  unsigned.forEach((op, relation) => comparisons.set(op, { family, relation, signed: false }));
}
register({ width: 8, vector: true, splat: b.SplatVecI8x16 },
  [b.LtSVecI8x16, b.LeSVecI8x16, b.GtSVecI8x16, b.GeSVecI8x16, b.EqVecI8x16, b.NeVecI8x16],
  [b.LtUVecI8x16, b.LeUVecI8x16, b.GtUVecI8x16, b.GeUVecI8x16]);
register({ width: 16, vector: true, splat: b.SplatVecI16x8 },
  [b.LtSVecI16x8, b.LeSVecI16x8, b.GtSVecI16x8, b.GeSVecI16x8, b.EqVecI16x8, b.NeVecI16x8],
  [b.LtUVecI16x8, b.LeUVecI16x8, b.GtUVecI16x8, b.GeUVecI16x8]);
register({ width: 32, vector: true, splat: b.SplatVecI32x4 },
  [b.LtSVecI32x4, b.LeSVecI32x4, b.GtSVecI32x4, b.GeSVecI32x4, b.EqVecI32x4, b.NeVecI32x4],
  [b.LtUVecI32x4, b.LeUVecI32x4, b.GtUVecI32x4, b.GeUVecI32x4]);
register({ width: 64, vector: true, splat: b.SplatVecI64x2 },
  [b.LtSVecI64x2, b.LeSVecI64x2, b.GtSVecI64x2, b.GeSVecI64x2, b.EqVecI64x2, b.NeVecI64x2], []);
register({ width: 32, vector: false },
  [b.LtSInt32, b.LeSInt32, b.GtSInt32, b.GeSInt32, b.EqInt32, b.NeInt32],
  [b.LtUInt32, b.LeUInt32, b.GtUInt32, b.GeUInt32]);
register({ width: 64, vector: false },
  [b.LtSInt64, b.LeSInt64, b.GtSInt64, b.GeSInt64, b.EqInt64, b.NeInt64],
  [b.LtUInt64, b.LeUInt64, b.GtUInt64, b.GeUInt64]);

const maskExtends = new Map<number, number>([
  [b.ExtendLowSVecI32x4ToVecI64x2, 0], [b.ExtendHighSVecI32x4ToVecI64x2, 2],
  [b.ExtendLowUVecI32x4ToVecI64x2, 0], [b.ExtendHighUVecI32x4ToVecI64x2, 2],
]);

function integerConstant(value: b.ConstInfo["value"]): bigint | undefined {
  if (typeof value === "number") return Number.isInteger(value) ? BigInt(value) : undefined;
  if (typeof value === "bigint") return value;
  if (typeof value === "object" && !Array.isArray(value) && "low" in value && "high" in value)
    return (BigInt(value.high >>> 0) << 32n) | BigInt(value.low >>> 0);
  return;
}

function lanes(m: b.Module, expr: number, family: Family): bigint[] | undefined {
  const input = immutableConstantInput(m, expr);
  const unary = family.vector && b.getExpressionId(input) === b.UnaryId ? b.getExpressionInfo(input) as b.UnaryInfo : undefined;
  const splat = unary?.op === family.splat && unary !== undefined;
  const ref = splat ? immutableConstantInput(m, unary.value) : input;
  if (b.getExpressionId(ref) !== b.ConstId) return;
  const { value } = b.getExpressionInfo(ref) as b.ConstInfo;
  if (family.vector && !splat) {
    if (!Array.isArray(value)) return;
    const view = new DataView(Uint8Array.from(value).buffer);
    const width = family.width;
    return Array.from({ length: 128 / width }, (_, lane) => {
      const offset = lane * width / 8;
      if (width === 64) return view.getBigUint64(offset, true);
      return BigInt(width === 32 ? view.getUint32(offset, true) : width === 16 ? view.getUint16(offset, true) : view.getUint8(offset));
    });
  }
  const word = integerConstant(value);
  if (word === undefined) return;
  return Array(splat ? 128 / family.width : 1).fill(BigInt.asUintN(family.width, word));
}

function bound(m: b.Module, ref: number) {
  if (!ref || b.getExpressionId(ref) !== b.BinaryId) return;
  const { op, left, right } = b.getExpressionInfo(ref) as b.BinaryInfo;
  const comparison = comparisons.get(op);
  if (!comparison) return;
  const { family, signed } = comparison;
  const rightBound = lanes(m, right, family);
  const constants = rightBound ?? lanes(m, left, family);
  if (!constants) return;
  const relation = !rightBound && comparison.relation < 4 ? comparison.relation ^ 2 : comparison.relation;
  const input = rightBound ? left : right;
  if (b.getExpressionId(input) !== b.LocalGetId && b.getExpressionId(input) !== b.LocalSetId) return;
  const local = b.getExpressionInfo(input) as b.LocalGetInfo | b.LocalSetInfo;
  const direct = local.id === b.LocalGetId;
  if (!direct && (local.id !== b.LocalSetId || !(local as b.LocalSetInfo).isTee)) return;
  return { family, signed, relation, constants, input, direct, index: local.index };
}

/** Represent a comparison as one or two intervals in unsigned bit order. */
function segments(width: Width, signed: boolean, relation: number, bits: bigint): Segment[] {
  const end = (1n << BigInt(width)) - 1n;
  if (relation === 4) return [[bits, bits]];
  if (relation === 5) {
    const pieces: Segment[] = [];
    if (bits !== 0n) pieces.push([0n, bits - 1n]);
    if (bits !== end) pieces.push([bits + 1n, end]);
    return pieces;
  }
  const sign = 1n << BigInt(width - 1);
  const min = signed ? -sign : 0n, max = signed ? sign - 1n : end;
  const value = signed ? BigInt.asIntN(width, bits) : bits;
  const first = relation < 2 ? min : value + (relation === 2 ? 1n : 0n);
  const last = relation >= 2 ? max : value - (relation === 0 ? 1n : 0n);
  if (first > last) return [];
  const lo = BigInt.asUintN(width, first), hi = BigInt.asUintN(width, last);
  return lo <= hi ? [[lo, hi]] : [[0n, hi], [lo, end]];
}

function interval(a: Segment[], c: Segment[], outside: boolean, end: bigint): Span | undefined {
  const parts: Segment[] = outside ? [...a, ...c] : [];
  if (!outside) {
    for (const [aLo, aHi] of a) for (const [cLo, cHi] of c) {
      const lo = aLo > cLo ? aLo : cLo, hi = aHi < cHi ? aHi : cHi;
      if (lo <= hi) parts.push([lo, hi]);
    }
  }
  parts.sort(([a], [c]) => a < c ? -1 : a > c ? 1 : 0);
  const merged: Segment[] = [];
  for (const [lo, hi] of parts) {
    const last = merged[merged.length - 1];
    if (last && lo <= last[1] + 1n) {
      if (hi > last[1]) merged[merged.length - 1] = [last[0], hi];
    } else merged.push([lo, hi]);
  }
  if (!merged.length) return { start: 0n, length: 0n };
  const [first, last] = merged[0];
  if (merged.length === 1) return { start: first, length: last - first + 1n };
  if (merged.length === 2 && first === 0n && merged[1][1] === end)
    return { start: merged[1][0], length: end - merged[1][0] + last + 2n };
  return;
}

export function fuseLaneIntervals(m: b.Module, expr: number, allowScalarI32 = true): number {
  const node = b.getExpressionInfo(expr);
  let left: number, right: number, outside: boolean, vector = false, eagerCondition = false;
  if (node.id === b.BinaryId) {
    const pair = node as b.BinaryInfo;
    vector = pair.op === b.AndVec128 || pair.op === b.OrVec128;
    outside = pair.op === b.OrInt32 || pair.op === b.OrVec128;
    if (!vector && !outside && pair.op !== b.AndInt32) return expr;
    left = pair.left;
    right = pair.right;
  } else if (node.id === b.IfId || node.id === b.SelectId) {
    const branch = node as b.IfInfo | b.SelectInfo;
    if (!branch.ifFalse) return expr;
    outside = b.getExpressionId(branch.ifTrue) === b.ConstId && (b.getExpressionInfo(branch.ifTrue) as b.ConstInfo).value === 1;
    if (!outside && (b.getExpressionId(branch.ifFalse) !== b.ConstId ||
        (b.getExpressionInfo(branch.ifFalse) as b.ConstInfo).value !== 0)) return expr;
    left = branch.condition;
    right = outside ? branch.ifFalse : branch.ifTrue;
    eagerCondition = node.id === b.SelectId;
  } else return expr;

  let extend: number | undefined, offset = 0;
  if (vector && b.getExpressionId(left) === b.UnaryId && b.getExpressionId(right) === b.UnaryId) {
    const a = b.getExpressionInfo(left) as b.UnaryInfo;
    const c = b.getExpressionInfo(right) as b.UnaryInfo;
    if (a.op === c.op) {
      const lane = maskExtends.get(a.op);
      if (lane !== undefined) {
        extend = a.op;
        offset = lane;
        left = a.value;
        right = c.value;
      }
    }
  }
  const a = bound(m, left), c = bound(m, right);
  if (!a || !c || a.family !== c.family || a.family.vector !== vector ||
      a.index !== c.index || !c.direct || (eagerCondition && !a.direct)) return expr;
  const { width } = a.family;
  if (!vector && width === 32 && !allowScalarI32) return expr;
  if (extend !== undefined && width !== 32) return expr;
  const size = 1n << BigInt(width), sign = size >> 1n;
  const lengths = a.constants.slice(offset, extend === undefined ? undefined : offset + 2).map((value, lane) =>
    interval(segments(width, a.signed, a.relation, value), segments(width, c.signed, c.relation, c.constants[offset + lane]), outside, size - 1n));
  if (!lengths.every(part => part !== undefined)) return expr;

  const laneConst = (values: readonly bigint[], pad = offset) => {
    if (!vector) return width === 32 ? m.i32.const(Number(BigInt.asIntN(32, values[0]))) : m.i64.const(BigInt.asIntN(64, values[0]));
    const bytes = new Uint8Array(16);
    values.forEach((value, lane) => {
      const word = BigInt.asUintN(width, value), start = (lane + pad) * (width / 8);
      for (let i = 0; i < width / 8; i++) bytes[start + i] = Number((word >> BigInt(8 * i)) & 255n);
    });
    return m.v128.const([...bytes]);
  };
  const zeroExtends = extend === b.ExtendLowUVecI32x4ToVecI64x2 || extend === b.ExtendHighUVecI32x4ToVecI64x2;
  const constant = (truth: boolean) => m.block(null, [m.drop(a.input), vector ?
    m.v128.const(Array.from({ length: 16 }, (_, i) => truth && (!zeroExtends || i % 8 < 4) ? 255 : 0)) :
    m.i32.const(Number(truth))], vector ? b.v128 : b.i32);
  if (lengths.every(part => part.length === 0n)) return constant(false);
  if (lengths.every(part => part.length === size)) return constant(true);

  const integer = !vector ? width === 32 ? m.i32 : m.i64 :
    width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
  const bias = lengths.map(part => -sign - part.start);
  const source = bias.every(value => BigInt.asUintN(width, value) === 0n) ? a.input : integer.add(a.input, laneConst(bias));
  // A biased interval starts at the minimum signed lane, letting one
  // signed comparison test both bounds even on i64x2.
  let mask = integer.lt_s(source, laneConst(lengths.map(part => (part.length === size ? 0n : part.length) - sign)));
  if (vector && lengths.some(part => part.length === size))
    mask = m.v128.or(mask, laneConst(lengths.map(part => part.length === size ? -1n : 0n)));
  if (extend === undefined) return mask;
  if (extend === b.ExtendLowSVecI32x4ToVecI64x2) return m.i64x2.extend_low_i32x4_s(mask);
  if (extend === b.ExtendHighSVecI32x4ToVecI64x2) return m.i64x2.extend_high_i32x4_s(mask);
  if (extend === b.ExtendLowUVecI32x4ToVecI64x2) return m.i64x2.extend_low_i32x4_u(mask);
  return m.i64x2.extend_high_i32x4_u(mask);
}

export class LaneIntervalFusion extends ExpressionRewriter {
  rewrites = 0;

  constructor(module: b.Module, private readonly allowScalarI32: boolean) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const out = fuseLaneIntervals(this.module, expr, this.allowScalarI32);
    if (out !== expr) this.rewrites++;
    return out;
  }
}

class IntervalCandidates extends ExpressionRewriter {
  private boundCount = 0;

  constructor(module: b.Module, private readonly convertedBounds: boolean, private readonly allowScalarI32: boolean) {
    super(module);
  }

  hasBounds(func: number): boolean {
    this.boundCount = 0;
    this.visit(b.getFunctionInfo(func).body);
    return this.boundCount >= 2;
  }

  protected visit(expr: number): number {
    if (!expr || this.boundCount >= 2) return expr;
    if (b.getExpressionId(expr) === b.BinaryId) {
      const { op } = b.getExpressionInfo(expr) as b.BinaryInfo;
      const comparison = comparisons.get(op);
      if (comparison && (this.allowScalarI32 || comparison.family.vector || comparison.family.width === 64) ||
          this.convertedBounds && isOrderedFloatComparison(op)) this.boundCount++;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    return expr;
  }
}

export function fuseExposedIntervals(module: b.Module, integerIntervalPairs: IntegerFloatComparisonMode,
  cleanup: readonly string[], allowScalarI32 = true): number {
  const candidates = new IntervalCandidates(module, !!integerIntervalPairs, allowScalarI32);
  const converted = integerIntervalPairs && new FloatComparisons(module, { squareRoots: false, integerIntervalPairs });
  const intervals = new LaneIntervalFusion(module, allowScalarI32);
  const total = () => intervals.rewrites + (converted ? converted.rewrites : 0);
  const exposeAndFuse = (func: number) => {
    const before = total();
    module.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals"]);
    if (converted) converted.runFunction(func);
    intervals.runFunction(func);
    return total() - before;
  };

  let rewrites = 0;
  let probe = "as-simd.interval-probe";
  while (module.getFunction(probe)) probe += ".";
  for (let i = 0, n = module.getNumFunctions(); i < n; i++) {
    const func = module.getFunctionByIndex(i);
    if (!candidates.hasBounds(func)) continue;
    const { params, results, vars, body } = b.getFunctionInfo(func);
    // Propagation can rearrange unrelated expressions. Only retain it
    // when it exposes an interval in this function.
    const trial = module.addFunction(probe, params, results, vars, module.copyExpression(body));
    let matched: number;
    try {
      matched = exposeAndFuse(trial);
    } finally {
      module.removeFunction(probe);
    }
    if (!matched) continue;
    rewrites += exposeAndFuse(func);
    module.runPassesOnFunction(func, ["simplify-locals", ...cleanup]);
  }
  return rewrites;
}
