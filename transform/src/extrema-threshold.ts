import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { predicateWidth } from "./threshold-reduction.js";

type Width = 8 | 16 | 32;
type Relation = "lt" | "le" | "gt" | "ge";
type Equality = "eq" | "ne";

function lane(bits: Width, signed: boolean, raw: number): number {
  const modulo = 2 ** bits;
  const value = (raw >>> 0) % modulo;
  return signed && value >= modulo / 2 ? value - modulo : value;
}

/** A comparison of two possible labels either recovers or inverts the mask. */
export function selectedLabelPredicate(bits: Width, signed: boolean, relation: Relation | Equality,
  reversed: boolean, on: number, off: number, cutoff: number): "identity" | "invert" | undefined {
  const bound = lane(bits, signed, cutoff);
  const test = (label: number) => {
    const value = lane(bits, signed, label);
    const lhs = reversed ? bound : value;
    const rhs = reversed ? value : bound;
    switch (relation) {
      case "eq": return lhs === rhs;
      case "ne": return lhs !== rhs;
      case "lt": return lhs < rhs;
      case "le": return lhs <= rhs;
      case "gt": return lhs > rhs;
      case "ge": return lhs >= rhs;
    }
  };
  const whenTrue = test(on);
  // Equal outcomes would discard a mask that could have effects or trap.
  if (whenTrue === test(off)) return;
  return whenTrue ? "identity" : "invert";
}

export function labelsDifferInSignBit(bits: Width, on: number, off: number): boolean {
  return ((on ^ off) >>> 0) % 2 ** bits === 2 ** (bits - 1);
}

/** Equality at a clipping rail selects a half-line. Past the rail the
 * result is constant, so keep the original input evaluation in that case. */
export function extremumEquality(bits: Width, signed: boolean, maximum: boolean,
  relation: Equality, bound: number, cutoff: number): Equality | Relation | undefined {
  const rail = lane(bits, signed, bound);
  const threshold = lane(bits, signed, cutoff);
  if (threshold === rail) {
    if (maximum) return relation === "eq" ? "le" : "gt";
    return relation === "eq" ? "ge" : "lt";
  }
  if ((threshold > rail) === maximum) return relation;
  return undefined;
}

/** The clamp is irrelevant when its bound lies on the same side of the
 * threshold as the values it would replace. */
export function irrelevantExtremumBound(bits: Width, signed: boolean, maximum: boolean,
  relation: Relation, reversed: boolean, bound: number, cutoff: number): boolean {
  // The predicates split at either x <= cutoff or x < cutoff, depending on
  // the comparison's strictness and which operand carries the value.
  const inclusiveLow = (relation === "le" || relation === "gt") !== reversed;
  const lastLow = lane(bits, signed, cutoff) - Number(!inclusiveLow);
  return (lane(bits, signed, bound) <= lastLow) === maximum;
}

const comparisons = new Map<number, { bits: Width; signed: boolean; relation: Relation; min: number; max: number }>();
const extrema = new Map<number, { bits: Width; signed: boolean; maximum: boolean; ordered: Record<Relation, number> }>();
const equalities = new Map<number, { bits: Width; relation: Equality }>();
const ops = b as unknown as Record<string, number>;
for (const bits of [8, 16, 32] as const) {
  const vector = `VecI${bits}x${128 / bits}`;
  equalities.set(ops["Eq" + vector], { bits, relation: "eq" });
  equalities.set(ops["Ne" + vector], { bits, relation: "ne" });
  for (const signed of [false, true]) {
    const suffix = (signed ? "S" : "U") + vector;
    const min = ops["Min" + suffix], max = ops["Max" + suffix];
    const ordered = { lt: ops["Lt" + suffix], le: ops["Le" + suffix], gt: ops["Gt" + suffix], ge: ops["Ge" + suffix] };
    for (const relation of ["lt", "le", "gt", "ge"] as const)
      comparisons.set(ordered[relation], { bits, signed, relation, min, max });
    extrema.set(min, { bits, signed, maximum: false, ordered });
    extrema.set(max, { bits, signed, maximum: true, ordered });
  }
}

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

export function foldExtremaThreshold(m: b.Module, expr: number): number {
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const equality = equalities.get(cmp.op);
  let match = comparisons.get(cmp.op);
  const bits = match?.bits ?? equality?.bits;
  if (bits === undefined) return expr;
  const right = integerSplat(m, cmp.right, bits);
  const cutoff = right ?? integerSplat(m, cmp.left, bits);
  if (cutoff === undefined) return expr;
  let reversed = right === undefined;
  const original = reversed ? cmp.right : cmp.left;
  const limit = reversed ? cmp.left : cmp.right;
  let value = original;
  let op = cmp.op;
  for (;;) {
    const clamp = b.getExpressionInfo(value) as b.BinaryInfo;
    if (clamp.id !== b.BinaryId) break;
    const extremum = extrema.get(clamp.op);
    if (!extremum || extremum.bits !== bits) break;
    const literal = integerSplat(m, clamp.right, bits);
    const bound = literal ?? integerSplat(m, clamp.left, bits);
    if (bound === undefined) break;
    if (match) {
      if (extremum.signed !== match.signed ||
          !irrelevantExtremumBound(bits, match.signed, extremum.maximum, match.relation, reversed, bound, cutoff)) break;
    } else {
      const next = extremumEquality(bits, extremum.signed, extremum.maximum, equality!.relation, bound, cutoff);
      if (!next) break;
      if (next !== "eq" && next !== "ne") {
        op = extremum.ordered[next];
        match = comparisons.get(op);
        reversed = false;
      }
    }
    value = literal === undefined ? clamp.right : clamp.left;
  }
  if (value === original) return expr;
  // Only pure splats were removed or reordered. The input still runs once.
  return raw._BinaryenBinary(m.ptr, op, reversed ? limit : value, reversed ? value : limit);
}

export function foldSelectedLabelThreshold(m: b.Module, expr: number): number {
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const ordered = comparisons.get(cmp.op);
  const match = ordered ?? equalities.get(cmp.op);
  if (!match) return expr;
  const { bits, relation } = match;
  const reversed = b.getExpressionId(cmp.left) !== b.SIMDTernaryId;
  const candidate = reversed ? cmp.right : cmp.left;
  if (b.getExpressionId(candidate) !== b.SIMDTernaryId) return expr;
  const select = b.getExpressionInfo(candidate) as b.SIMDTernaryInfo;
  if (select.op !== b.BitselectVec128) return expr;
  const cutoff = integerSplat(m, reversed ? cmp.left : cmp.right, bits);
  if (cutoff === undefined) return expr;
  const on = integerSplat(m, select.a, bits);
  const off = integerSplat(m, select.b, bits);
  if (on === undefined || off === undefined) return expr;
  const plan = selectedLabelPredicate(bits, ordered?.signed ?? false, relation, reversed, on, off, cutoff);
  if (!plan) return expr;
  if (predicateWidth(select.c) * 8 >= bits)
    return plan === "identity" ? select.c : m.v128.not(select.c);
  // If only the sign bit differs, even a partial mask chooses one of the two labels.
  if (!labelsDifferInSignBit(bits, on, off)) return expr;
  const lanes = bits === 8 ? m.i8x16 : bits === 16 ? m.i16x8 : m.i32x4;
  const zero = m.v128.const(Array(16).fill(0));
  return plan === "identity" ? lanes.lt_s(select.c, zero) : lanes.ge_s(select.c, zero);
}
