export type LaneRelation = "eq" | "ne" | "lt" | "le" | "gt" | "ge";
export const reverseLaneRelation: Record<LaneRelation, LaneRelation> = {
  eq: "eq", ne: "ne", lt: "gt", le: "ge", gt: "lt", ge: "le",
};

/** For mixed extensions, one operand's high lanes outrank the entire
 * other operand in the widened order. */
export function mixedComparisonMask(relation: LaneRelation, leftSigned: boolean, signedOrder: boolean) {
  const checkLeft = leftSigned !== signedOrder;
  const truthWhenHigh = relation === "ne" || relation !== "eq" &&
    (checkLeft ? relation === "gt" || relation === "ge" : relation === "lt" || relation === "le");
  return { checkLeft, truthWhenHigh };
}

/** Read a wide literal only if it is the exact extension of a narrow lane.
 * Sign extension preserves unsigned order as well as signed order. */
export function narrowComparisonConstant(bits: 8 | 16, signedExtension: boolean, literal: number): number | undefined {
  const span = 2 ** bits;
  const wideMask = span * span - 1;
  const raw = literal >>> 0;
  const low = raw & (span - 1);
  const extended = signedExtension && low >= span / 2 ? wideMask + 1 - span + low : low;
  return extended === ((raw & wideMask) >>> 0) ? low : undefined;
}
