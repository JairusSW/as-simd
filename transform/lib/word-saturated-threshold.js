import { AssertionExpression, CallExpression, Node, } from "assemblyscript/dist/assemblyscript.js";
import { translateSaturatedThreshold } from "./saturated-threshold.js";
import { simpleType, walk } from "./source-tree.js";
import { signedDotLiteral } from "./word-halfword-dot.js";
export function foldWordSaturatedThresholds(fn, method) {
    if (!fn.body)
        return;
    walk(fn.body, node => {
        if (!(node instanceof CallExpression) || node.args.length !== 2)
            return;
        const comparison = /^(gt|ge|lt|le)<([iu])(8|16)>$/.exec(method(node) ?? "");
        if (!comparison)
            return;
        const [, op, kind, width] = comparison;
        const bits = Number(width);
        const splat = (expr) => {
            if (!(expr instanceof CallExpression) || expr.args.length !== 1)
                return;
            const splatMethod = method(expr);
            if (splatMethod !== `splat<i${width}>` && splatMethod !== `splat<u${width}>`)
                return;
            const arg = expr.args[0];
            const type = splatMethod.slice(6, -1);
            if (arg instanceof AssertionExpression && simpleType(arg.toType ?? undefined, type))
                return signedDotLiteral(arg.expression);
            const literal = signedDotLiteral(arg);
            const magnitude = 2 ** (type.startsWith("i") ? bits - 1 : bits);
            const minimum = type.startsWith("i") ? -magnitude : 0;
            if (literal !== undefined && literal >= minimum && literal < magnitude)
                return literal;
            return undefined;
        };
        const right = splat(node.args[1]);
        const cutoff = right ?? splat(node.args[0]);
        if (cutoff === undefined)
            return;
        const valueIndex = right === undefined ? 1 : 0;
        const bound = node.args[1 - valueIndex];
        const crossesAbove = (op === "gt" || op === "le") !== (valueIndex === 1);
        let threshold = cutoff;
        let value = node.args[valueIndex];
        while (value instanceof CallExpression && value.args.length === 2) {
            const operation = method(value);
            const subtract = operation === `sub_sat<${kind}${width}>`;
            if (!subtract && operation !== `add_sat<${kind}${width}>`)
                break;
            const rhs = splat(value.args[1]);
            const bias = rhs ?? (subtract ? undefined : splat(value.args[0]));
            if (bias === undefined)
                break;
            const adjusted = translateSaturatedThreshold(bits, kind === "i", crossesAbove, threshold, bias, subtract);
            if (adjusted === undefined)
                break;
            threshold = adjusted;
            value = value.args[rhs === undefined ? 1 : 0];
        }
        if (value === node.args[valueIndex])
            return;
        const unsigned = method(bound) === `splat<u${width}>`;
        const modulus = 2 ** bits;
        threshold &= modulus - 1;
        if (!unsigned && threshold >= modulus / 2)
            threshold -= modulus;
        const range = bound.args[0].range;
        const literal = Node.createIntegerLiteralExpression(i64_new(Math.abs(threshold)), range);
        bound.args[0] = threshold < 0 ? Node.createUnaryPrefixExpression(82, literal, range) : literal;
        node.args[valueIndex] = value;
    });
}
