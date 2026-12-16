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
