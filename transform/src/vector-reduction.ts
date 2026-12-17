import { simdTarget } from "./target.js";
import { fusePairwiseProduct } from "./dot-product.js";
import { integerSplat } from "./integer-splat.js";
import { sameInputs } from "./packed-arithmetic.js";
import b from "assemblyscript/binaryen";

const extremum = new Map<number, number>();
const reversedExtremum = new Map<number, number>();
const integerComparisons = new Map<number, { bits: 8 | 16 | 32; signed: boolean; greater: boolean; inclusive: boolean }>();
for (const [less, greater, min, max, bits, signed] of [
  [
    [b.LtUVecI8x16, b.LeUVecI8x16],
    [b.GtUVecI8x16, b.GeUVecI8x16],
    b.MinUVecI8x16,
    b.MaxUVecI8x16,
    8, false,
  ],
  [
    [b.LtSVecI8x16, b.LeSVecI8x16],
    [b.GtSVecI8x16, b.GeSVecI8x16],
    b.MinSVecI8x16,
    b.MaxSVecI8x16,
    8, true,
  ],
  [
    [b.LtUVecI16x8, b.LeUVecI16x8],
    [b.GtUVecI16x8, b.GeUVecI16x8],
    b.MinUVecI16x8,
    b.MaxUVecI16x8,
    16, false,
  ],
  [
    [b.LtSVecI16x8, b.LeSVecI16x8],
    [b.GtSVecI16x8, b.GeSVecI16x8],
    b.MinSVecI16x8,
    b.MaxSVecI16x8,
    16, true,
  ],
  [
    [b.LtUVecI32x4, b.LeUVecI32x4],
    [b.GtUVecI32x4, b.GeUVecI32x4],
    b.MinUVecI32x4,
    b.MaxUVecI32x4,
    32, false,
  ],
  [
    [b.LtSVecI32x4, b.LeSVecI32x4],
    [b.GtSVecI32x4, b.GeSVecI32x4],
    b.MinSVecI32x4,
    b.MaxSVecI32x4,
    32, true,
  ],
] as const) {
  for (const op of less) extremum.set(op, min);
  for (const op of greater) extremum.set(op, max);
  for (const op of less) reversedExtremum.set(op, max);
  for (const op of greater) reversedExtremum.set(op, min);
  for (const [i, op] of [...less, ...greater].entries())
    integerComparisons.set(op, { bits, signed, greater: i >= 2, inclusive: (i & 1) !== 0 });
}
// Saturating subtraction acts as a predicate only under any_true.
extremum.set(b.SubSatUVecI8x16, b.MaxUVecI8x16);
extremum.set(b.SubSatUVecI16x8, b.MaxUVecI16x8);
// Pseudo extrema select their first operand on equality and unordered
// comparisons. Both cases take the false arm of a strict comparison.
const pseudoExtremum = new Map<number, readonly [direct: number, reversed: number]>([
  [b.LtVecF32x4, [b.PMinVecF32x4, b.PMaxVecF32x4]],
  [b.GtVecF32x4, [b.PMaxVecF32x4, b.PMinVecF32x4]],
  [b.LtVecF64x2, [b.PMinVecF64x2, b.PMaxVecF64x2]],
  [b.GtVecF64x2, [b.PMaxVecF64x2, b.PMinVecF64x2]],
]);
const raw = b as unknown as {
  _BinaryenStoreSetValue(expr: number, value: number): void;
  _BinaryenBinary(
    module: number,
    op: number,
    left: number,
    right: number,
  ): number;
};

function sameThreshold(a: number, c: number): boolean {
  const x = b.getExpressionInfo(a),
    y = b.getExpressionInfo(c);
  if (x.id !== y.id) return false;
  if (x.id === b.GlobalGetId)
    return (x as b.GlobalGetInfo).name === (y as b.GlobalGetInfo).name;
  if (x.id === b.LocalGetId)
    return (x as b.LocalGetInfo).index === (y as b.LocalGetInfo).index;
  if (x.id !== b.ConstId) return false;
  const left = (x as b.ConstInfo).value,
    right = (y as b.ConstInfo).value;
  return (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.every((v, i) => v === right[i])
  );
}

/** Reduce a union of identical ordered predicates before comparing. Grouped
 * scans can supply expressions as inputs when the shared bound is immutable. */
export function foldThresholdUnion(m: b.Module, union: number, writes?: ReadonlySet<number>): number {
  let predicate: b.BinaryInfo | undefined;
  let bound = 0;
  let constant: number | undefined;
  let op = 0;
  let reversed = false;
  const combine = (opcode: number, a: number, c: number) => raw._BinaryenBinary(m.ptr, opcode, a, c);
  const stable = (expr: number) => {
    const info = b.getExpressionInfo(expr);
    return info.id === b.ConstId || info.id === b.LocalGetId && !writes?.has((info as b.LocalGetInfo).index) ||
      info.id === b.GlobalGetId &&
      !b.getGlobalInfo(m.getGlobal((info as b.GlobalGetInfo).name)).mutable;
  };
  const reduce = (expr: number): number => {
    const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (pair.id !== b.BinaryId) return 0;
    if (pair.op === b.OrVec128) {
      const left = reduce(pair.left);
      if (!left) return 0;
      const right = reduce(pair.right);
      return right ? combine(op, left, right) : 0;
    }
    if (!extremum.has(pair.op)) return 0;
    if (!predicate) {
      if (writes) {
        const order = integerComparisons.get(pair.op);
        if (!order) return 0;
        constant = integerSplat(m, pair.right, order.bits);
        reversed = constant === undefined && !stable(pair.right);
        if (reversed) constant = integerSplat(m, pair.left, order.bits);
        if (constant === undefined && !stable(reversed ? pair.left : pair.right)) return 0;
      }
      predicate = pair;
      bound = reversed ? pair.left : pair.right;
      op = (reversed ? reversedExtremum : extremum).get(pair.op)!;
    }
    const input = reversed ? pair.right : pair.left;
    if (!writes && b.getExpressionId(input) !== b.LocalGetId) return 0;
    if (pair.op !== predicate.op) return 0;
    const other = reversed ? pair.left : pair.right;
    const equal = constant === undefined ? sameThreshold(other, bound) :
      integerSplat(m, other, integerComparisons.get(pair.op)!.bits) === constant;
    return equal ? input : 0;
  };
  const value = reduce(union);
  return value && predicate ? (reversed ? combine(predicate.op, bound, value) : combine(predicate.op, value, bound)) : 0;
}

// Check whether evaluating the second arm can change the first arm's
// saved value before the comparison reads it again.
export function preserves(expr: number, read: number): boolean {
  const node = b.getExpressionInfo(expr);
  const saved = b.getExpressionInfo(read);
  if (saved.id === b.ConstId) return true;
  switch (node.id) {
    case b.ConstId:
    case b.LocalGetId:
    case b.GlobalGetId:
      return true;
    case b.LocalSetId: {
      const set = node as b.LocalSetInfo;
      return (
        (saved.id !== b.LocalGetId ||
          set.index !== (saved as b.LocalGetInfo).index) &&
        preserves(set.value, read)
      );
    }
    case b.LoadId:
      return preserves((node as b.LoadInfo).ptr, read);
    case b.BinaryId: {
      const pair = node as b.BinaryInfo;
      return preserves(pair.left, read) && preserves(pair.right, read);
    }
    default:
      return false;
  }
}

function matchesSaved(arm: number, operand: number): boolean {
  if (sameThreshold(arm, operand)) return true;
  const saved = b.getExpressionInfo(arm) as b.LocalSetInfo;
  const read = b.getExpressionInfo(operand) as b.LocalGetInfo;
  return (
    saved.id === b.LocalSetId &&
    saved.isTee &&
    read.id === b.LocalGetId &&
    saved.index === read.index
  );
}

function floatExtremum(m: b.Module, select: b.SIMDTernaryInfo, cmp: b.BinaryInfo,
  ops: readonly [number, number], expr: number): number {
  const direct = matchesSaved(select.a, cmp.left) && matchesSaved(select.b, cmp.right);
  if (!direct && !(matchesSaved(select.a, cmp.right) && matchesSaved(select.b, cmp.left))) return expr;
  const taken = direct ? cmp.left : cmp.right;
  if (!preserves(select.b, taken)) return expr;
  const op = ops[direct ? 0 : 1];
  if (b.getExpressionId(select.a) === b.LocalSetId) {
    // Save the true operand before evaluating the false operand as in bitselect.
    return m.block(null, [m.drop(select.a), raw._BinaryenBinary(m.ptr, op, select.b, taken)], b.v128);
  }
  return raw._BinaryenBinary(m.ptr, op, select.b, select.a);
}

function adjacentBound(m: b.Module, select: b.SIMDTernaryInfo, compare: b.BinaryInfo, expr: number): number {
  const { bits, signed, greater, inclusive } = integerComparisons.get(compare.op)!;
  const constantOnTrue = integerSplat(m, select.a, bits) !== undefined;
  const limit = constantOnTrue ? select.a : select.b;
  const value = constantOnTrue ? select.b : select.a;
  const valueOnLeft = matchesSaved(value, compare.left);
  if (!valueOnLeft && !matchesSaved(value, compare.right)) return expr;
  const constant = integerSplat(m, limit, bits);
  const threshold = integerSplat(m, valueOnLeft ? compare.right : compare.left, bits);
  if (constant === undefined || threshold === undefined) return expr;

  const sign = 2 ** (bits - 1);
  const lane = (x: number) => signed && x >= sign ? x - 2 * sign : x;
  const upper = (greater === valueOnLeft) === constantOnTrue;
  const step = upper ? 1 : -1;
  // Either integer at the boundary produces a min/max: at the adjacent
  // lane value the replacement and the unchanged operand are equal.
  const firstOutside = lane(threshold) + (inclusive === constantOnTrue ? 0 : step);
  if (lane(constant) !== firstOutside && lane(constant) !== firstOutside - step) return expr;
  const op = (constantOnTrue === valueOnLeft ? reversedExtremum : extremum).get(compare.op)!;
  return raw._BinaryenBinary(m.ptr, op, value, limit);
}

// x ^ ((x ^ y) & cmp(x, y)) picks y where the comparison holds.
export function maskedExtremum(m: b.Module, expr: number): number {
  const outer = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (outer.op !== b.XorVec128) return expr;
  const mask = b.getExpressionInfo(outer.right) as b.BinaryInfo;
  if (mask.id !== b.BinaryId || mask.op !== b.AndVec128) return expr;
  const first = b.getExpressionInfo(mask.left) as b.BinaryInfo;
  const second = b.getExpressionInfo(mask.right) as b.BinaryInfo;
  if (first.id !== b.BinaryId || second.id !== b.BinaryId) return expr;
  const compareFirst = first.op !== b.XorVec128;
  const comparison = compareFirst ? first.op : second.op;
  const pseudo = pseudoExtremum.get(comparison);
  if ((compareFirst && second.op !== b.XorVec128) || (!pseudo && !reversedExtremum.has(comparison))) return expr;
  // Keep the original x and the first evaluation of y. The other reads must
  // refer to those same values after any assignments made while evaluating y.
  for (const [read, y] of [[first.left, first.right], [first.right, first.left]]) {
    if (!matchesSaved(outer.left, read) || !preserves(y, read)) continue;
    const xOnLeft = sameThreshold(read, second.left) && matchesSaved(y, second.right);
    if (!xOnLeft && !(sameThreshold(read, second.right) && matchesSaved(y, second.left))) continue;
    const xComparedFirst = compareFirst ? read === first.left : xOnLeft;
    const op = pseudo ? pseudo[xComparedFirst ? 1 : 0] :
      (xComparedFirst ? reversedExtremum : extremum).get(comparison)!;
    return raw._BinaryenBinary(m.ptr, op, outer.left, y);
  }
  return expr;
}

// ARM64 has a vector bit-select instruction. Keep the original evaluations
// in order, including any tee that initializes a later operand.
export function armBitselect(m: b.Module, expr: number): number {
  const root = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (root.op === b.OrVec128) {
    const yes = b.getExpressionInfo(root.left) as b.BinaryInfo;
    const no = b.getExpressionInfo(root.right) as b.BinaryInfo;
    // A previously saved comparison may fuse to a stronger lane min/max
    // when its enclosing block is visited.
    if (yes.id !== b.BinaryId || yes.op !== b.AndVec128 ||
        no.id !== b.BinaryId || no.op !== b.AndNotVec128 ||
        b.getExpressionId(yes.right) !== b.LocalSetId || !matchesSaved(yes.right, no.right) || !preserves(no.left, no.right)) return expr;
    const other = m.block(null, [m.drop(yes.right), no.left], b.v128);
    return m.v128.bitselect(yes.left, other, no.right);
  }
  if (root.op !== b.XorVec128) return expr;
  const mask = b.getExpressionInfo(root.right) as b.BinaryInfo;
  if (mask.id !== b.BinaryId || mask.op !== b.AndVec128 ||
      ![b.LocalGetId, b.ConstId].includes(b.getExpressionId(mask.left))) return expr;
  const delta = b.getExpressionInfo(mask.right) as b.BinaryInfo;
  if (delta.id !== b.BinaryId || delta.op !== b.XorVec128 ||
      !matchesSaved(root.left, delta.right) || !preserves(delta.left, delta.right) ||
      !preserves(delta.left, mask.left)) return expr;
  return m.block(null, [
    m.drop(root.left), m.v128.bitselect(delta.left, delta.right, mask.left),
  ], b.v128);
}

// A comparison used twice often remains in a local before its masked store.
// Keep its definition intact for live mask users and side effects of both arms.
export function fuseMaskedStore(m: b.Module, block: number): boolean {
  const { children } = b.getExpressionInfo(block) as b.BlockInfo;
  let changed = false;
  for (let i = 1; i < children.length; i++) {
    if (b.getExpressionId(children[i]) !== b.StoreId ||
        b.getExpressionId(children[i - 1]) !== b.LocalSetId) continue;
    const store = b.getExpressionInfo(children[i]) as b.StoreInfo;
    if (store.bytes !== 16 || ![b.ConstId, b.LocalGetId, b.GlobalGetId].includes(b.getExpressionId(store.ptr))) continue;
    const save = b.getExpressionInfo(children[i - 1]) as b.LocalSetInfo;
    const cmp = b.getExpressionInfo(save.value) as b.BinaryInfo;
    if (save.isTee || cmp.id !== b.BinaryId || !reversedExtremum.has(cmp.op)) continue;
    const either = b.getExpressionInfo(store.value) as b.BinaryInfo;
    if (either.id !== b.BinaryId || either.op !== b.OrVec128) continue;
    let yes = b.getExpressionInfo(either.left) as b.BinaryInfo;
    let no = b.getExpressionInfo(either.right) as b.BinaryInfo;
    if (yes.op === b.AndNotVec128) [yes, no] = [no, yes];
    if (yes.id !== b.BinaryId || no.id !== b.BinaryId ||
        yes.op !== b.AndVec128 || no.op !== b.AndNotVec128) continue;
    const mask = b.getExpressionInfo(no.right) as b.LocalGetInfo;
    if (mask.id !== b.LocalGetId || mask.index !== save.index) continue;
    const maskOnLeft = sameThreshold(yes.left, no.right);
    if (!maskOnLeft && !sameThreshold(yes.right, no.right)) continue;
    const a = maskOnLeft ? yes.right : yes.left;
    const c = no.left;
    if (sameThreshold(a, no.right) || sameThreshold(c, no.right)) continue;
    const direct = matchesSaved(cmp.left, a) && matchesSaved(cmp.right, c);
    const first = direct ? a : c, second = direct ? c : a;
    if (!direct && !(matchesSaved(cmp.left, c) && matchesSaved(cmp.right, a))) continue;
    if (!preserves(cmp.right, first)) continue;
    const op = (direct ? extremum : reversedExtremum).get(cmp.op)!;
    raw._BinaryenStoreSetValue(children[i], raw._BinaryenBinary(m.ptr, op, first, second));
    changed = true;
  }
  return changed;
}

export class VectorReductionRewriter {
  private readonly fuseDots = simdTarget() === "x64";

  constructor(private readonly module: b.Module) {}

  fusePositiveDifference(expr: number, measuredOnly = false): number {
    const mask = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (mask.op !== b.AndVec128) return expr;
    const first = b.getExpressionInfo(mask.left) as b.BinaryInfo;
    const second = b.getExpressionInfo(mask.right) as b.BinaryInfo;
    if (first.id !== b.BinaryId || second.id !== b.BinaryId) return expr;
    const compareFirst = integerComparisons.has(first.op);
    const compare = compareFirst ? first : second;
    const sub = compareFirst ? second : first;
    const order = integerComparisons.get(compare.op);
    if (!order || sub.op !== { 8: b.SubVecI8x16, 16: b.SubVecI16x8, 32: b.SubVecI32x4 }[order.bits]) return expr;
    if (measuredOnly && (order.bits === 8 && order.signed || order.bits === 16 && !order.signed)) return expr;
    const [high, low] = order.greater ? [compare.left, compare.right] : [compare.right, compare.left];
    const reversed = compareFirst && !order.greater;
    // Keep whichever input expressions originally evaluated first. The
    // second operation has to read the same values without side effects.
    const { left, right } = compareFirst ? compare : sub;
    const laterLeft = compareFirst ? reversed ? sub.right : sub.left : high;
    const laterRight = compareFirst ? reversed ? sub.left : sub.right : low;
    if (!sameInputs(left, right, laterLeft, laterRight, false)) return expr;
    const m = this.module;
    if (!order.signed && order.bits !== 32) {
      const lane = order.bits === 8 ? m.i8x16 : m.i16x8;
      if (!reversed) return lane.sub_saturate_u(left, right);
      return m.block(null, [m.drop(left), m.drop(right), lane.sub_saturate_u(sub.left, sub.right)], b.v128);
    }
    // max(a,b) - b is zero below the threshold and is otherwise the
    // exact distance in the lane's unsigned range.
    const max = (order.greater ? extremum : reversedExtremum).get(compare.op)!;
    const clamp = raw._BinaryenBinary(m.ptr, max, left, right);
    return raw._BinaryenBinary(m.ptr, sub.op, clamp, compareFirst ? sub.right : low);
  }

  fuseAbsoluteDifference(expr: number): number {
    const select = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
    if (select.op !== b.BitselectVec128) return expr;
    const compare = b.getExpressionInfo(select.c) as b.BinaryInfo;
    if (compare.id !== b.BinaryId) return expr;
    const order = integerComparisons.get(compare.op);
    if (!order) return expr;
    const a = order.greater ? compare.right : compare.left;
    const c = order.greater ? compare.left : compare.right;
    if (b.getExpressionId(a) !== b.LocalGetId || b.getExpressionId(c) !== b.LocalGetId) return expr;
    const sub = { 8: b.SubVecI8x16, 16: b.SubVecI16x8, 32: b.SubVecI32x4 }[order.bits];
    const first = b.getExpressionInfo(select.a) as b.BinaryInfo;
    const second = b.getExpressionInfo(select.b) as b.BinaryInfo;
    if (first.id !== b.BinaryId || first.op !== sub || second.id !== b.BinaryId || second.op !== sub ||
        !matchesSaved(first.left, c) || !matchesSaved(first.right, a) || !preserves(first.right, c) ||
        !sameThreshold(second.left, a) || !sameThreshold(second.right, c)) return expr;

    const combine = (op: number, left: number, right: number) => raw._BinaryenBinary(this.module.ptr, op, left, right);
    // Keep the first arm first. Its operands can include the original load
    // and tee, which must run before the second arm reads the saved values.
    const max = (order.greater ? extremum : reversedExtremum).get(compare.op)!;
    const min = (order.greater ? reversedExtremum : extremum).get(compare.op)!;
    return combine(sub, combine(max, first.left, first.right), combine(min, second.left, second.right));
  }

  // The comparison mask selects an entire integer lane from one arm.
  // Keep both original arms, including assignments that save a load.
  fuseExtremum(expr: number): number {
    const select = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
    if (select.op !== b.BitselectVec128) return expr;
    const compare = b.getExpressionInfo(select.c) as b.BinaryInfo;
    if (compare.id !== b.BinaryId) return expr;
    const pseudo = pseudoExtremum.get(compare.op);
    if (pseudo) return floatExtremum(this.module, select, compare, pseudo, expr);
    if (!reversedExtremum.has(compare.op)) return expr;
    let op: number | undefined;
    if (
      matchesSaved(select.a, compare.left) &&
      matchesSaved(select.b, compare.right) &&
      preserves(select.b, compare.left)
    )
      op = extremum.get(compare.op);
    else if (
      matchesSaved(select.a, compare.right) &&
      matchesSaved(select.b, compare.left) &&
      preserves(select.b, compare.right)
    )
      op = reversedExtremum.get(compare.op);
    if (op === undefined) return adjacentBound(this.module, select, compare, expr);
    // Put the computed input first. The matching checks above prove the
    // second arm preserves the earlier read of the threshold.
    if (
      b.getExpressionId(select.b) === b.LocalSetId &&
      b.getExpressionId(select.a) !== b.LocalSetId
    )
      return raw._BinaryenBinary(this.module.ptr, op, select.b, select.a);
    return raw._BinaryenBinary(this.module.ptr, op, select.a, select.b);
  }

  rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.UnaryId) return expr;
    const test = b.getExpressionInfo(expr) as b.UnaryInfo;
    if (test.op !== b.AnyTrueVec128)
      return this.fuseDots
        ? fusePairwiseProduct(this.module, test, expr)
        : expr;
    const root = b.getExpressionInfo(test.value) as b.BinaryInfo;
    if (root.id !== b.BinaryId || root.op !== b.OrVec128) return expr;
    const value = foldThresholdUnion(this.module, test.value);
    return value ? this.module.v128.any_true(value) : expr;
  }
}
