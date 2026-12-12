import { IdentifierExpression, IntegerLiteralExpression, UnaryPrefixExpression, } from "assemblyscript/dist/assemblyscript.js";
export function signedDotLiteral(expr) {
    const negative = expr instanceof UnaryPrefixExpression && expr.operator === 82;
    const literal = negative ? expr.operand : expr;
    if (!(literal instanceof IntegerLiteralExpression))
        return;
    const value = i64_to_f64(literal.value) * (negative ? -1 : 1);
    if (value < -0x80000000 || value > 0x7fffffff)
        return;
    return value;
}
export function halfwordCoefficients(expr, splat, constructor) {
    if (expr.typeArguments?.length)
        return;
    const construct = constructor && expr.expression instanceof IdentifierExpression &&
        expr.expression.text === "i16x8" && expr.args.length === 8;
    if (!construct && (!splat || expr.args.length !== 1))
        return;
    const values = [];
    for (const arg of expr.args) {
        const value = signedDotLiteral(arg);
        if (value === undefined || value < -32768 || value > 32767)
            return;
        values.push(value);
    }
    return splat ? Array(8).fill(values[0]) : values;
}
export function halfwordDotWeights(expr, splat, constructor) {
    const values = halfwordCoefficients(expr, splat, constructor);
    if (!values)
        return;
    const [a, b] = values;
    if (values.some((weight, lane) => weight !== (lane % 2 === 0 ? a : b)))
        return;
    return [a, b];
}
export function boundedHalfwordDot(weights, bound) {
    if (weights.length !== 8 || weights.every((weight, i) => weight === weights[i % 2]) ||
        weights.some((weight, i) => weight < 0 || (i % 2 === 0 && bound * (weight + weights[i + 1]) > 65535)))
        return;
    const coefficients = [];
    for (let i = 0; i < weights.length; i += 2)
        coefficients.push(BigInt(weights[i + 1]) | (BigInt(weights[i]) << 16n));
    return coefficients;
}
export function packedBoundedDot(input, even, odd) {
    return `(((${input} * u64(${even})) >> 16) & 0xffff) | ` +
        `((((${input} >> 32) * u64(${odd})) & 0xffff0000) << 16)`;
}
export function packedHalfwordDot(weights, input, name, prefix, offset = 0) {
    const repeat = (word) => "0x" + (word | (word << 32n)).toString(16);
    if (weights.every(weight => weight === 0))
        return { steps: "", value: `u64(${repeat(BigInt(offset >>> 0))})` };
    const sign = (weight) => weight < 0 ? 0x7fffn : 0x8000n;
    const xor = repeat(sign(weights[0]) | (sign(weights[1]) << 16n));
    const bias = (weights.reduce((sum, weight) => sum + Math.abs(weight) * (weight < 0 ? 32767 : 32768), 0) - offset) >>> 0;
    const shifted = ["", " >> 16"];
    const parts = weights.map((weight, lane) => ({
        factor: Math.abs(weight),
        select: `((${name}${shifted[lane]}) & 0x0000ffff0000ffff)`,
    })).filter(part => part.factor !== 0);
    const multiply = (terms, factor) => factor === 1
        ? terms.join(" + ") : `((${terms.join(" + ")}) * ${factor})`;
    const sum = parts.length === 2 && parts[0].factor === parts[1].factor
        ? multiply(parts.map(part => part.select), parts[0].factor)
        : parts.map(part => multiply([part.select], part.factor)).join(" + ");
    const unbias = offset ? "unbiasDotOffset" : "unbiasPackedDot<u32>";
    return { steps: `const ${name} = ${input} ^ ${xor};`, value: `${prefix}.${unbias}(${sum}, ${repeat(BigInt(bias))})` };
}
