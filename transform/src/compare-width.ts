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

/** Project wide per-lane limits onto the original lane order. */
export function planPackedThreshold(bits: 8 | 16, values: readonly number[],
  signedExtension: boolean, signed: boolean, relation: LaneRelation) {
  const span = 2 ** bits, sign = span / 2, wideSpan = span * span;
  const threshold: number[] = [], always: number[] = [], never: number[] = [];
  for (const value of values) {
    const exact = narrowComparisonConstant(bits, signedExtension, value);
    let limit = exact ?? 0;
    let truth: boolean | undefined;
    if (exact === undefined) {
      if (relation === "eq" || relation === "ne") truth = relation === "ne";
      else if (signedExtension && !signed) {
        // An unsigned comparison of sign-extended lanes has a gap
        // between positive values and the extended negative encodings.
        limit = relation === "lt" || relation === "ge" ? sign : sign - 1;
      } else {
        const ordered = signed && value >= wideSpan / 2 ? value - wideSpan : value;
        const belowDomain = ordered < (signedExtension ? -sign : 0);
        const above = relation === "gt" || relation === "ge";
        truth = belowDomain === above;
        // An inclusive comparison admits the entire range at one endpoint.
        // A strict comparison rejects the entire range at the other endpoint.
        const inclusive = relation === "le" || relation === "ge";
        if (truth === inclusive) {
          const signedLane = signed && signedExtension;
          const minimum = signedLane ? sign : 0;
          const maximum = signedLane ? sign - 1 : span - 1;
          limit = above === inclusive ? minimum : maximum;
          truth = undefined;
        }
      }
    }
    threshold.push(limit);
    always.push(truth === true ? span - 1 : 0);
    never.push(truth === false ? span - 1 : 0);
  }
  return { threshold, always, never };
}

/** Every halfword has an exact f32 representation. Translate strict and
 * inclusive bounds separately before projecting them onto the lane range. */
export function planPackedFloatThreshold(bounds: readonly number[], signed: boolean, relation: LaneRelation) {
  const min = signed ? -32768 : 0, max = signed ? 32767 : 65535;
  const limits = bounds.map(bound => {
    const value = Math.fround(bound);
    if (Number.isNaN(value)) return (relation === "lt" || relation === "le" ? min - 1 : max + 1) >>> 0;
    const cutoff = relation === "lt" || relation === "ge" ? Math.ceil(value) :
      relation === "le" || relation === "gt" ? Math.floor(value) :
      Number.isInteger(value) ? value : max + 1;
    return Math.max(min - 1, Math.min(max + 1, cutoff)) >>> 0;
  });
  return planPackedThreshold(16, limits, signed, true, relation);
}
