import { CallExpression, ParenthesizedExpression } from "assemblyscript/dist/assemblyscript.js";
import { floatStreamLiteral } from "./word-float-stream.js";
function callOf(expr) {
    while (expr instanceof ParenthesizedExpression)
        expr = expr.expression;
    return expr instanceof CallExpression ? expr : undefined;
}
export function floatNarrowPack(root, lane, resolveHelper) {
    const outer = /^narrow<([iu])(16|32)>$/.exec(lane(root) ?? "");
    if (!outer || root.args.length !== 2)
        return;
    const width = outer[2] === "16" ? 8 : 16;
    const signed = outer[1] === "i";
    const limit = (1 << (signed ? width - 1 : width)) - 1;
    const floor = signed ? -limit - 1 : 0;
    const conversions = [];
    function strip(value, op, bound) {
        const call = callOf(value);
        if (!call || call.args.length !== 2 || lane(call) !== `${op}<f32>`)
            return;
        for (const [literal, input] of [[call.args[1], call.args[0]], [call.args[0], call.args[1]]]) {
            const splat = callOf(literal);
            if (!splat || splat.args.length !== 1 || lane(splat) !== "splat<f32>")
                continue;
            const token = floatStreamLiteral(splat.args[0], "f32");
            if (token !== undefined && Math.fround(Number(token.slice(4, -1))) === bound)
                return input;
        }
        return undefined;
    }
    function conversion(expr, unsignedHalf) {
        const call = callOf(expr);
        if (!call)
            return;
        const helper = resolveHelper(call);
        if (helper && (helper.returnType !== "v128" || helper.writes.length))
            return;
        const convert = helper ? callOf(helper.result) : call;
        const method = convert && lane(convert);
        if (!convert || convert.args.length !== 1 || method !== "trunc_sat<i32>" && method !== "trunc_sat<u32>")
            return;
        const unsigned = method === "trunc_sat<u32>";
        const original = convert.args[0], unary = callOf(original);
        const rounding = unary?.args.length === 1 ? /^(nearest|ceil|floor|trunc)<f32>$/.exec(lane(unary) ?? "") : undefined;
        const value = rounding && unary ? unary.args[0] : original;
        const outsideMax = strip(value, "max", floor);
        const upper = strip(outsideMax ?? value, "min", limit);
        if (unsignedHalf && (signed || upper === undefined))
            return;
        const canUseSigned = !unsigned || (!signed && upper !== undefined);
        const binding = helper ? { call, helper } : undefined;
        if (!canUseSigned)
            return { value: original, fromUnsigned: true, binding };
        const stripped = upper === undefined ? outsideMax : strip(upper, "max", floor) ?? upper;
        return stripped === undefined ? { value: original, fromUnsigned: unsigned, binding } :
            { value: stripped, fromUnsigned: false, round: rounding?.[1], binding };
    }
    for (const operand of root.args) {
        if (width === 16) {
            const leaf = conversion(operand, false);
            if (!leaf)
                return;
            conversions.push(leaf);
        }
        else {
            const inner = callOf(operand);
            const method = inner && lane(inner);
            if (!inner || inner.args.length !== 2 || method !== "narrow<i32>" && method !== "narrow<u32>")
                return;
            for (const arg of inner.args) {
                const leaf = conversion(arg, method === "narrow<u32>");
                if (!leaf)
                    return;
                conversions.push(leaf);
            }
        }
    }
    return { width, type: (signed ? "i" : "u") + width, conversions };
}
