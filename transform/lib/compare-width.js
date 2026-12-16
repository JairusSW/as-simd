export const reverseLaneRelation = {
    eq: "eq", ne: "ne", lt: "gt", le: "ge", gt: "lt", ge: "le",
};
export function mixedComparisonMask(relation, leftSigned, signedOrder) {
    const checkLeft = leftSigned !== signedOrder;
    const truthWhenHigh = relation === "ne" || relation !== "eq" &&
        (checkLeft ? relation === "gt" || relation === "ge" : relation === "lt" || relation === "le");
    return { checkLeft, truthWhenHigh };
}
export function narrowComparisonConstant(bits, signedExtension, literal) {
    const span = 2 ** bits;
    const wideMask = span * span - 1;
    const raw = literal >>> 0;
    const low = raw & (span - 1);
    const extended = signedExtension && low >= span / 2 ? wideMask + 1 - span + low : low;
    return extended === ((raw & wideMask) >>> 0) ? low : undefined;
}
export function planPackedThreshold(bits, values, signedExtension, signed, relation) {
    const span = 2 ** bits, sign = span / 2, wideSpan = span * span;
    const threshold = [], always = [], never = [];
    for (const value of values) {
        const exact = narrowComparisonConstant(bits, signedExtension, value);
        let limit = exact ?? 0;
        let truth;
        if (exact === undefined) {
            if (relation === "eq" || relation === "ne")
                truth = relation === "ne";
            else if (signedExtension && !signed) {
                limit = relation === "lt" || relation === "ge" ? sign : sign - 1;
            }
            else {
                const ordered = signed && value >= wideSpan / 2 ? value - wideSpan : value;
                const belowDomain = ordered < (signedExtension ? -sign : 0);
                const above = relation === "gt" || relation === "ge";
                truth = belowDomain === above;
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
export function planPackedFloatThreshold(bounds, signed, relation) {
    const min = signed ? -32768 : 0, max = signed ? 32767 : 65535;
    const limits = bounds.map(bound => {
        const value = Math.fround(bound);
        if (Number.isNaN(value))
            return (relation === "lt" || relation === "le" ? min - 1 : max + 1) >>> 0;
        const cutoff = relation === "lt" || relation === "ge" ? Math.ceil(value) :
            relation === "le" || relation === "gt" ? Math.floor(value) :
                Number.isInteger(value) ? value : max + 1;
        return Math.max(min - 1, Math.min(max + 1, cutoff)) >>> 0;
    });
    return planPackedThreshold(16, limits, signed, true, relation);
}
