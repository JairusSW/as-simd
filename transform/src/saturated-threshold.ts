import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { laneValue, saturatedOffset } from "./saturated-bias.js";

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

const families = [
  { bits: 8, signed: true, add: b.AddSatSVecI8x16, sub: b.SubSatSVecI8x16,
    high: [b.GtSVecI8x16, b.LeSVecI8x16], low: [b.GeSVecI8x16, b.LtSVecI8x16] },
  { bits: 8, signed: false, add: b.AddSatUVecI8x16, sub: b.SubSatUVecI8x16,
    high: [b.GtUVecI8x16, b.LeUVecI8x16], low: [b.GeUVecI8x16, b.LtUVecI8x16] },
  { bits: 16, signed: true, add: b.AddSatSVecI16x8, sub: b.SubSatSVecI16x8,
    high: [b.GtSVecI16x8, b.LeSVecI16x8], low: [b.GeSVecI16x8, b.LtSVecI16x8] },
  { bits: 16, signed: false, add: b.AddSatUVecI16x8, sub: b.SubSatUVecI16x8,
    high: [b.GtUVecI16x8, b.LeUVecI16x8], low: [b.GeUVecI16x8, b.LtUVecI16x8] },
] as const;

const comparisons = new Map<number, { family: typeof families[number]; high: boolean }>();
const differences = new Map(families.map(family => [family.sub, family] as const));
const relations = ["gt", "le", "ge", "lt"] as const;
for (const family of families) {
  for (const op of family.high) comparisons.set(op, { family, high: true });
  for (const op of family.low) comparisons.set(op, { family, high: false });
}

export type SaturatedRelation = typeof relations[number] | "eq" | "ne";
const reverseRelation = { gt: "lt", le: "ge", ge: "le", lt: "gt", eq: "eq", ne: "ne" } as const;

/** Signed saturation preserves zero and sign. Unsigned subtraction reaches
 * zero for the entire half-line x <= y. */
export function saturatedDifferenceRelation(relation: SaturatedRelation, signed: boolean,
  reversed: boolean): SaturatedRelation | undefined {
  const order = reversed ? reverseRelation[relation] : relation;
  if (signed) return order;
  if (order === "eq" || order === "le") return "le";
  if (order === "ne" || order === "gt") return "gt";
  return undefined;
}

function compareDifferenceWithZero(m: b.Module, expr: number): number | undefined {
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const family = comparisons.get(cmp.op)?.family;
  const equality = cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8;
  const inequality = cmp.op === b.NeVecI8x16 || cmp.op === b.NeVecI16x8;
  if (!family && !equality && !inequality) return;
  const bits = family?.bits ?? (cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16 ? 8 : 16);
  const left = b.getExpressionInfo(cmp.left) as b.BinaryInfo;
  const reversed = left.id !== b.BinaryId || !differences.has(left.op);
  const diff = reversed ? b.getExpressionInfo(cmp.right) as b.BinaryInfo : left;
  if (diff.id !== b.BinaryId) return;
  const lanes = differences.get(diff.op);
  if (!lanes || lanes.bits !== bits || (family && family !== lanes) ||
      integerSplat(m, reversed ? cmp.left : cmp.right, bits) !== 0) return;
  const ordered = [...lanes.high, ...lanes.low];
  const relation = equality ? "eq" : inequality ? "ne" : relations[ordered.indexOf(cmp.op)];
  const direct = saturatedDifferenceRelation(relation, lanes.signed, reversed);
  if (!direct) return;
  const op = direct === "eq" || direct === "ne" ? cmp.op : ordered[relations.indexOf(direct)];
  // The operands still evaluate left to right, including trapping loads and tees.
  return raw._BinaryenBinary(m.ptr, op, diff.left, diff.right);
}

export function translateSaturatedThreshold(bits: 8 | 16, signed: boolean,
  crossesAbove: boolean, cutoff: number, offset: number, subtract: boolean): number | undefined {
  const half = 2 ** (bits - 1);
  const threshold = laneValue(bits, signed, cutoff);
  const first = (signed ? -half : 0) + Number(!crossesAbove);
  const last = (signed ? half : 2 * half) - 1 - Number(crossesAbove);
  const bias = laneValue(bits, signed, offset);
  const adjusted = threshold + (subtract ? bias : -bias);
  // Interior cutoffs split the same two sets before or after clipping.
  // An endpoint can make the result constant, so leave its evaluation intact.
  return threshold >= first && threshold <= last && adjusted >= first && adjusted <= last ? adjusted : undefined;
}

type ThresholdPlan = {
  bits: 8 | 16;
  signed: boolean;
  input: number;
  greater: boolean;
  cutoff: number;
  compare(value: number): number;
};

function railComparison(m: b.Module, cmp: b.BinaryInfo, forwarded?: number): number | undefined {
  const bytes = cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16;
  if (!bytes && cmp.op !== b.EqVecI16x8 && cmp.op !== b.NeVecI16x8) return;
  const bits = bytes ? 8 : 16;
  const right = integerSplat(m, cmp.right, bits);
  const cutoff = right ?? integerSplat(m, cmp.left, bits);
  if (cutoff === undefined) return;
  const input = right === undefined ? cmp.right : cmp.left;
  const value = b.getExpressionInfo(forwarded ?? input) as b.BinaryInfo;
  if (value.id !== b.BinaryId) return;
  const family = families.find(f => f.bits === bits && (f.add === value.op || f.sub === value.op));
  if (!family) return;
  const minimum = family.signed ? 2 ** (bits - 1) : 0;
  const maximum = (family.signed ? minimum : 2 ** bits) - 1;
  const equal = cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8;
  // Equality to a clipping rail selects the entire saturated half-line.
  const op = cutoff === maximum ? family.low[equal ? 0 : 1] :
    cutoff === minimum ? family.high[equal ? 1 : 0] : undefined;
  if (op !== undefined) return raw._BinaryenBinary(m.ptr, op, input, right === undefined ? cmp.left : cmp.right);
  return undefined;
}

export function saturatedThreshold(m: b.Module, expr: number, forwarded?: number): ThresholdPlan | undefined {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const match = comparisons.get(cmp.op);
  if (!match) {
    const rail = railComparison(m, cmp, forwarded);
    return rail === undefined ? undefined : saturatedThreshold(m, rail, forwarded);
  }
  const { family, high } = match;
  const { bits, signed } = family;
  const right = integerSplat(m, cmp.right, bits);
  const cutoff = right ?? integerSplat(m, cmp.left, bits);
  if (cutoff === undefined) return;
  const reversed = right === undefined;
  const operand = reversed ? cmp.right : cmp.left;
  if (forwarded !== undefined && b.getExpressionId(operand) !== b.LoadId) return;
  const original = forwarded ?? operand;
  const crossesAbove = high !== reversed;
  let input = original, threshold = cutoff;
  for (;;) {
    const step = saturatedOffset(m, input, family);
    if (!step) break;
    const adjusted = translateSaturatedThreshold(bits, signed, crossesAbove, threshold, step.immediate, step.subtract);
    if (adjusted === undefined) break;
    threshold = adjusted;
    input = step.input;
  }
  if (input === original) return;
  const greater = (cmp.op === family.high[0] || cmp.op === family.low[0]) !== reversed;
  return { bits, signed, input, greater, cutoff: threshold - Number(!crossesAbove),
    compare(value: number): number {
      const bound = (bits === 8 ? m.i8x16 : m.i16x8).splat(m.i32.const(threshold));
      return reversed ? raw._BinaryenBinary(m.ptr, cmp.op, bound, value)
        : raw._BinaryenBinary(m.ptr, cmp.op, value, bound);
    },
  };
}

export function foldSaturatedThreshold(m: b.Module, expr: number): number {
  const difference = compareDifferenceWithZero(m, expr);
  if (difference !== undefined) return difference;
  const plan = saturatedThreshold(m, expr);
  return plan ? plan.compare(plan.input) : expr;
}
