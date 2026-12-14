import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
export function irrelevantExtremumBound(bits, signed, maximum, relation, reversed, bound, cutoff) {
    const modulo = 2 ** bits;
    const lane = (raw) => {
        const value = (raw >>> 0) % modulo;
        return signed && value >= modulo / 2 ? value - modulo : value;
    };
    const inclusiveLow = (relation === "le" || relation === "gt") !== reversed;
    const lastLow = lane(cutoff) - Number(!inclusiveLow);
    return (lane(bound) <= lastLow) === maximum;
}
const comparisons = new Map();
for (const bits of [8, 16, 32]) {
    for (const signed of [false, true]) {
        const suffix = (signed ? "S" : "U") + `VecI${bits}x${128 / bits}`;
        const ops = b;
        for (const [relation, prefix] of [["lt", "Lt"], ["le", "Le"], ["gt", "Gt"], ["ge", "Ge"]])
            comparisons.set(ops[prefix + suffix], { bits, signed, relation, min: ops["Min" + suffix], max: ops["Max" + suffix] });
    }
}
const raw = b;
export function foldExtremaThreshold(m, expr) {
    const cmp = b.getExpressionInfo(expr);
    const match = comparisons.get(cmp.op);
    if (!match)
        return expr;
    const { bits, signed, relation, min, max } = match;
    const right = integerSplat(m, cmp.right, bits);
    const cutoff = right ?? integerSplat(m, cmp.left, bits);
    if (cutoff === undefined)
        return expr;
    const reversed = right === undefined;
    const original = reversed ? cmp.right : cmp.left;
    let value = original;
    for (;;) {
        const clamp = b.getExpressionInfo(value);
        if (clamp.id !== b.BinaryId || (clamp.op !== min && clamp.op !== max))
            break;
        const literal = integerSplat(m, clamp.right, bits);
        const bound = literal ?? integerSplat(m, clamp.left, bits);
        if (bound === undefined || !irrelevantExtremumBound(bits, signed, clamp.op === max, relation, reversed, bound, cutoff))
            break;
        value = literal === undefined ? clamp.right : clamp.left;
    }
    if (value === original)
        return expr;
    return raw._BinaryenBinary(m.ptr, cmp.op, reversed ? cmp.left : value, reversed ? value : cmp.right);
}
