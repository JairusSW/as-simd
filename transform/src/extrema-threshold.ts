import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

type Width = 8 | 16 | 32;
type Relation = "lt" | "le" | "gt" | "ge";

/** The clamp is irrelevant when its bound lies on the same side of the
 * threshold as the values it would replace. */
export function irrelevantExtremumBound(bits: Width, signed: boolean, maximum: boolean,
  relation: Relation, reversed: boolean, bound: number, cutoff: number): boolean {
  const modulo = 2 ** bits;
  const lane = (raw: number) => {
    const value = (raw >>> 0) % modulo;
    return signed && value >= modulo / 2 ? value - modulo : value;
  };
  // The predicates split at either x <= cutoff or x < cutoff, depending on
  // the comparison's strictness and which operand carries the value.
  const inclusiveLow = (relation === "le" || relation === "gt") !== reversed;
  const lastLow = lane(cutoff) - Number(!inclusiveLow);
  return (lane(bound) <= lastLow) === maximum;
}

const comparisons = new Map<number, { bits: Width; signed: boolean; relation: Relation; min: number; max: number }>();
for (const bits of [8, 16, 32] as const) {
  for (const signed of [false, true]) {
    const suffix = (signed ? "S" : "U") + `VecI${bits}x${128 / bits}`;
    const ops = b as unknown as Record<string, number>;
    for (const [relation, prefix] of [["lt", "Lt"], ["le", "Le"], ["gt", "Gt"], ["ge", "Ge"]] as const)
      comparisons.set(ops[prefix + suffix], { bits, signed, relation, min: ops["Min" + suffix], max: ops["Max" + suffix] });
  }
}

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

export function foldExtremaThreshold(m: b.Module, expr: number): number {
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const match = comparisons.get(cmp.op);
  if (!match) return expr;
  const { bits, signed, relation, min, max } = match;
  const right = integerSplat(m, cmp.right, bits);
  const cutoff = right ?? integerSplat(m, cmp.left, bits);
  if (cutoff === undefined) return expr;
  const reversed = right === undefined;
  const original = reversed ? cmp.right : cmp.left;
  let value = original;
  for (;;) {
    const clamp = b.getExpressionInfo(value) as b.BinaryInfo;
    if (clamp.id !== b.BinaryId || (clamp.op !== min && clamp.op !== max)) break;
    const literal = integerSplat(m, clamp.right, bits);
    const bound = literal ?? integerSplat(m, clamp.left, bits);
    if (bound === undefined || !irrelevantExtremumBound(bits, signed, clamp.op === max, relation, reversed, bound, cutoff)) break;
    value = literal === undefined ? clamp.right : clamp.left;
  }
  if (value === original) return expr;
  // Only pure splats were removed. Keep the possibly trapping input in its
  // original evaluation position and keep the original comparison.
  return raw._BinaryenBinary(m.ptr, cmp.op, reversed ? cmp.left : value, reversed ? value : cmp.right);
}
