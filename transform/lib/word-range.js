import { CallExpression, IdentifierExpression, IntegerLiteralExpression, UnaryPrefixExpression, } from "assemblyscript/dist/assemblyscript.js";
function signedLiteral(expr) {
    if (expr instanceof IntegerLiteralExpression)
        return i64_to_f64(expr.value);
    if (expr instanceof UnaryPrefixExpression && expr.operator === 82 &&
        expr.operand instanceof IntegerLiteralExpression)
        return -i64_to_f64(expr.operand.value);
    return undefined;
}
export function signedWordRange(input, reduction, operation, laneCall, helper) {
    const width = /^all_true<i(8|16|32)>$/.exec(reduction)?.[1];
    if (!width || (helper && helper.params.length !== 1) ||
        !(input instanceof CallExpression) || operation(input) !== "and" || input.args.length !== 2)
        return;
    let operands = input.args;
    if (helper?.writes.length === 2) {
        const [a, b] = helper.writes;
        if (a.name === b.name || a.name === helper.params[0] || b.name === helper.params[0] ||
            operands.some(arg => !(arg instanceof IdentifierExpression)))
            return;
        const names = operands.map(arg => arg.text);
        if (!(names.includes(a.name) && names.includes(b.name)))
            return;
        operands = [a.value, b.value];
    }
    else if (helper?.writes.length)
        return;
    function bound(expr) {
        if (!(expr instanceof CallExpression) || expr.args.length !== 2)
            return;
        const method = laneCall(expr)?.[0];
        if (method !== `ge<i${width}>` && method !== `le<i${width}>`)
            return;
        const [value, limit] = expr.args;
        if (!(value instanceof IdentifierExpression) || (helper && value.text !== helper.params[0]) ||
            !(limit instanceof CallExpression) || limit.args.length !== 1 ||
            laneCall(limit)?.[0] !== `splat<i${width}>`)
            return;
        const n = signedLiteral(limit.args[0]);
        const sign = 2 ** (Number(width) - 1);
        if (n === undefined || !Number.isInteger(n) || n < -sign || n >= sign)
            return;
        return { n, value, lower: method.startsWith("ge") };
    }
    const first = bound(operands[0]);
    const last = bound(operands[1]);
    if (!first || !last || first.lower === last.lower || first.value.text !== last.value.text)
        return;
    const lower = first.lower ? first.n : last.n;
    const upper = first.lower ? last.n : first.n;
    const length = upper - lower + 1;
    if (!Number.isInteger(Math.log2(length)))
        return;
    function repeated(n) {
        const lane = BigInt.asUintN(Number(width), BigInt(n));
        return "0x" + lane.toString(16).padStart(Number(width) / 4, "0").repeat(64 / Number(width));
    }
    return {
        value: first.value,
        type: "i" + width,
        lastLower: last.lower ? "bool" : "i32",
        bias: repeated(-lower),
        outside: repeated(~(length - 1)),
        lastLimit: repeated(last.n),
    };
}
