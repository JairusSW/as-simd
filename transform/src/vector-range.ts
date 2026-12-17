import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";
import { LocalValues } from "./local-values.js";
import { ExpressionRewriter } from "./visitor.js";

const widths = [
  { bits: 8, eq: b.EqVecI8x16, ne: b.NeVecI8x16, signed: [b.LtSVecI8x16, b.LeSVecI8x16, b.GtSVecI8x16, b.GeSVecI8x16],
    unsigned: [b.LtUVecI8x16, b.LeUVecI8x16, b.GtUVecI8x16, b.GeUVecI8x16] },
  { bits: 16, eq: b.EqVecI16x8, ne: b.NeVecI16x8, signed: [b.LtSVecI16x8, b.LeSVecI16x8, b.GtSVecI16x8, b.GeSVecI16x8],
    unsigned: [b.LtUVecI16x8, b.LeUVecI16x8, b.GtUVecI16x8, b.GeUVecI16x8] },
  { bits: 32, eq: b.EqVecI32x4, ne: b.NeVecI32x4, signed: [b.LtSVecI32x4, b.LeSVecI32x4, b.GtSVecI32x4, b.GeSVecI32x4],
    unsigned: [b.LtUVecI32x4, b.LeUVecI32x4, b.GtUVecI32x4, b.GeUVecI32x4] },
] satisfies { bits: 8 | 16 | 32; eq: number; ne: number; signed: number[]; unsigned: number[] }[];

type Width = typeof widths[number]["bits"];
type Sign = 0 | 1 | undefined;
const unsignedComparisons = new Map(widths.flatMap(width => width.unsigned.map((op, relation) =>
  [op, { width, relation }] as const)));
const widenUnsigned = new Map([
  [b.ExtendLowUVecI8x16ToVecI16x8, 16], [b.ExtendHighUVecI8x16ToVecI16x8, 16],
  [b.ExtendLowUVecI16x8ToVecI32x4, 32], [b.ExtendHighUVecI16x8ToVecI32x4, 32],
  [b.Load8x8UVec128, 16], [b.Load16x4UVec128, 32],
]);
const rightShifts = new Map([[b.ShrUVecI8x16, 8], [b.ShrUVecI16x8, 16], [b.ShrUVecI32x4, 32]]);
const leftShifts = new Map([[b.ShlVecI8x16, 8], [b.ShlVecI16x8, 16], [b.ShlVecI32x4, 32]]);
const unsignedMin = new Map([[b.MinUVecI8x16, 8], [b.MinUVecI16x8, 16], [b.MinUVecI32x4, 32]]);
const unsignedMax = new Map([[b.MaxUVecI8x16, 8], [b.MaxUVecI16x8, 16], [b.MaxUVecI32x4, 32]]);

class LaneSigns extends LocalValues {
  private readonly signs = new Map<string, Sign>();

  sign(expr: number, bits: Width, bit = bits - 1, depth = 24): Sign {
    if (!depth || !expr) return;
    const m = this.module;
    const value = immutableConstantInput(m, expr);
    const node = b.getExpressionInfo(value);
    const next = (at: number, position = bit) => this.sign(at, bits, position, depth - 1);
    switch (node.id) {
      case b.ConstId: {
        const bytes = (node as b.ConstInfo).value;
        if (!Array.isArray(bytes)) return;
        const stride = bits / 8;
        const offset = bit >> 3;
        const shift = bit & 7;
        const expected = (bytes[offset] >>> shift & 1) as 0 | 1;
        return bytes.every((byte, i) => i % stride !== offset || (byte >>> shift & 1) === expected) ? expected : undefined;
      }
      case b.LocalGetId: {
        const { index } = node as b.LocalGetInfo;
        if (!this.complete || index < this.firstLocal) return;
        const key = `${index}:${bits}:${bit}`;
        if (this.signs.has(key)) return this.signs.get(key);
        // All writes must preserve the proof. Locals start at zero even on
        // paths where no assignment dominates the comparison.
        this.signs.set(key, undefined);
        const result = (this.writes.get(index) ?? []).every(write => next(write) === 0) ? 0 : undefined;
        this.signs.set(key, result);
        return result;
      }
      case b.LocalSetId: {
        const set = node as b.LocalSetInfo;
        if (set.isTee) return next(set.value);
        return;
      }
      case b.UnaryId:
      case b.SIMDLoadId: {
        if (widenUnsigned.get((node as b.UnaryInfo | b.SIMDLoadInfo).op) === bits && bit >= bits / 2) return 0;
        const literal = integerSplat(m, value, bits);
        if (literal !== undefined) return (literal >>> bit & 1) as 0 | 1;
        return;
      }
      case b.SIMDShiftId: {
        const { op, vec, shift } = node as b.SIMDShiftInfo;
        const left = leftShifts.get(op) === bits;
        if (!left && rightShifts.get(op) !== bits) return;
        const count = b.getExpressionInfo(immutableConstantInput(m, shift)) as b.ConstInfo;
        if (count.id !== b.ConstId || typeof count.value !== "number") return;
        const offset = count.value & (bits - 1);
        const position = bit + (left ? -offset : offset);
        return position < 0 || position >= bits ? 0 : next(vec, position);
      }
      case b.SelectId: {
        const { ifTrue, ifFalse } = node as b.SelectInfo;
        const first = next(ifTrue);
        return first !== undefined && next(ifFalse) === first ? first : undefined;
      }
      case b.BinaryId: {
        const { op, left, right } = node as b.BinaryInfo;
        const and = op === b.AndVec128 || bit === bits - 1 && unsignedMin.get(op) === bits;
        const or = op === b.OrVec128 || bit === bits - 1 && unsignedMax.get(op) === bits;
        if (!and && !or && op !== b.XorVec128) return;
        const a = next(left), c = next(right);
        if (and && (a === 0 || c === 0)) return 0;
        if (or && (a === 1 || c === 1)) return 1;
        if (a === undefined || c === undefined) return;
        return op === b.XorVec128 ? (a ^ c) as 0 | 1 : a;
      }
    }
    return undefined;
  }
}

/** Use the signed vector compare when unsigned ordering has the same sign bit. */
export class LaneComparisons extends ExpressionRewriter {
  rewrites = 0;
  private facts?: LaneSigns;

  runFunction(fn: number): void {
    this.facts = undefined;
    super.runFunction(fn);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.BinaryId) return expr;
    const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
    const match = unsignedComparisons.get(op);
    if (!match) return expr;
    const { width, relation } = match;
    const { bits } = width;
    const m = this.module;
    const rhs = integerSplat(m, right, bits);
    const bound = rhs ?? integerSplat(m, left, bits);
    const normal = rhs === undefined ? relation ^ 2 : relation;
    if (bound !== undefined && bound + Number(normal === 1 || normal === 2) === 2 ** (bits - 1)) {
      // At the midpoint the unsigned comparison is just the sign test.
      const lanes = bits === 8 ? m.i8x16 : bits === 16 ? m.i16x8 : m.i32x4;
      const input = rhs === undefined ? right : left;
      const zero = lanes.splat(m.i32.const(0));
      this.rewrites++;
      return normal < 2 ? lanes.ge_s(input, zero) : lanes.lt_s(input, zero);
    }

    const facts = this.facts ??= new LaneSigns(m, this.currentFunction);
    const first = facts.sign(left, bits);
    if (first === undefined || facts.sign(right, bits) !== first) return expr;
    // Reuse the original operands in order. They can trap or write locals.
    this.rewrites++;
    const lanes = bits === 8 ? m.i8x16 : bits === 16 ? m.i16x8 : m.i32x4;
    switch (relation) {
      case 0: return lanes.lt_s(left, right);
      case 1: return lanes.le_s(left, right);
      case 2: return lanes.gt_s(left, right);
      default: return lanes.ge_s(left, right);
    }
  }
}

/** A lane whose selected upper bits are all clear or all set occupies one
 * end of the unsigned range. Compare it directly against that boundary. */
export function foldHighLaneMask(m: b.Module, expr: number, mode: "compare" | "shift", halfwordsOnly = false): number {
  const compare = b.getExpressionInfo(expr) as b.BinaryInfo;
  const width = widths.find(({ eq, ne }) => eq === compare.op || ne === compare.op);
  if (!width || halfwordsOnly && width.bits !== 16) return expr;
  const { bits } = width;
  const left = integerSplat(m, compare.left, bits);
  const expected = left ?? integerSplat(m, compare.right, bits);
  if (expected === undefined) return expr;
  const masked = b.getExpressionInfo(left === undefined ? compare.left : compare.right) as b.BinaryInfo;
  if (masked.id !== b.BinaryId || masked.op !== b.AndVec128) return expr;
  const constant = integerSplat(m, masked.right, bits);
  const mask = constant ?? integerSplat(m, masked.left, bits);
  if (mask === undefined || expected !== 0 && expected !== mask) return expr;
  const threshold = 2 ** bits - mask;
  if (threshold <= 1 || (threshold & (threshold - 1)) !== 0 || mask === 0) return expr;

  const lanes = bits === 8 ? m.i8x16 : bits === 16 ? m.i16x8 : m.i32x4;
  const input = constant === undefined ? masked.right : masked.left;
  const equal = compare.op === width.eq;
  if (mode === "shift" && expected === 0) {
    const high = lanes.shr_u(input, m.i32.const(Math.log2(threshold)));
    const zero = lanes.splat(m.i32.const(0));
    return equal ? lanes.eq(high, zero) : lanes.ne(high, zero);
  }
  const lower = equal === (expected === 0);
  const bound = lanes.splat(m.i32.const(expected === 0 ? threshold : mask));
  return lower ? lanes.lt_u(input, bound) : lanes.ge_u(input, bound);
}

function bound(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number) {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const { left, right, op } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const width = widths.find(w => (allowSigned && w.signed.includes(op)) ||
    (unsignedMinWidth > 0 && w.bits >= unsignedMinWidth && w.unsigned.includes(op)));
  if (!width) return;
  const unsigned = width.unsigned.includes(op);
  let kind = (unsigned ? width.unsigned : width.signed).indexOf(op);
  const reversed = integerSplat(m, left, width.bits) !== undefined;
  const variable = reversed ? right : left;
  const literal = reversed ? left : right;
  if (reversed) kind ^= 2;
  const local = b.getExpressionInfo(variable) as b.LocalGetInfo | b.LocalSetInfo;
  if (b.getExpressionType(variable) !== b.v128 || (local.id !== b.LocalGetId &&
      (local.id !== b.LocalSetId || !(local as b.LocalSetInfo).isTee))) return;
  const raw = integerSplat(m, literal, width.bits);
  if (raw === undefined) return;
  const sign = 2 ** (width.bits - 1);
  const value = unsigned || raw < sign ? raw : raw - 2 * sign;
  const lower = kind >= 2;
  const inclusive = (kind & 1) !== 0;
  return {
    bits: width.bits,
    unsigned,
    index: local.index,
    variable,
    readsLocal: local.id === b.LocalGetId,
    lower,
    value: inclusive ? value : value + (lower ? 1 : -1),
  };
}

export function fuseVectorRange(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const outside = op === b.OrVec128;
  if (op !== b.AndVec128 && !outside) return expr;
  const a = bound(m, left, allowSigned, unsignedMinWidth);
  const c = bound(m, right, allowSigned, unsignedMinWidth);
  if (!a || !c || a.bits !== c.bits || a.unsigned !== c.unsigned ||
      a.index !== c.index || a.lower === c.lower || !c.readsLocal) return expr;
  const lowerBound = a.lower ? a.value : c.value;
  const upperBound = a.lower ? c.value : a.value;
  // An OR of half-lines accepts the complement of the gap between them.
  const lower = outside ? upperBound + 1 : lowerBound;
  const upper = outside ? lowerBound - 1 : upperBound;
  const sign = 2 ** (a.bits - 1);
  const length = upper - lower + 1;
  const min = a.unsigned ? 0 : -sign;
  if (lower < min || upper >= min + 2 * sign || length <= 0 || length >= 2 * sign) return expr;
  const lanes = a.bits === 8 ? m.i8x16 : a.bits === 16 ? m.i16x8 : m.i32x4;
  const constant = (value: number) => {
    const bytes = Array.from({ length: 16 }, (_, i) => (value >>> (8 * (i % (a.bits / 8)))) & 255);
    return m.v128.const(bytes);
  };
  // Wrap the inclusive interval to start at the minimum signed lane.
  // One comparison then checks both source bounds.
  const biased = lower === -sign ? a.variable : lanes.add(a.variable, constant(-sign - lower));
  const limit = constant(length - sign);
  return outside ? lanes.ge_s(biased, limit) : lanes.lt_s(biased, limit);
}
