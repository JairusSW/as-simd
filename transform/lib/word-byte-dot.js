import { CallExpression, IdentifierExpression, IntegerLiteralExpression, } from "assemblyscript/dist/assemblyscript.js";
import { halfwordCoefficients } from "./word-halfword-dot.js";
const literal = (value) => "0x" + value.toString(16);
export function constantByteDot(expr, lanes, splat, byteConstructor) {
    if (!(expr instanceof CallExpression) || expr.typeArguments?.length)
        return;
    const construct = byteConstructor && expr.expression instanceof IdentifierExpression &&
        expr.expression.text === "i8x16" && expr.args.length === 16;
    if (!construct && (!splat || expr.args.length !== 1))
        return;
    const weights = [];
    for (const arg of expr.args) {
        if (!(arg instanceof IntegerLiteralExpression))
            return;
        const value = i64_to_f64(arg.value);
        if (value < 0 || value > 127)
            return;
        weights.push(value);
    }
    if (!construct)
        weights.push(...new Array(15).fill(weights[0]));
    return planByteDot(weights, lanes);
}
function planByteDot(weights, lanes, unsigned = false) {
    const half = (start) => {
        let xor = 0n, bias = 0n;
        const products = new Map();
        for (let i = 0; i < 8; i++) {
            const weight = weights[start + i];
            const factor = Math.abs(weight);
            const mask = unsigned ? (weight < 0 ? 255 : 0) : weight < 0 ? 127 : 128;
            xor |= BigInt(mask) << BigInt(i * 8);
            if (!weight)
                continue;
            const shift = (i % lanes) * 8;
            const offset = BigInt((i & ~(lanes - 1)) * 8);
            bias += BigInt(mask * factor) << offset;
            const masks = products.get(factor) ?? new Map();
            masks.set(shift, (masks.get(shift) ?? 0n) | (255n << offset));
            products.set(factor, masks);
        }
        const coefficients = weights.slice(start, start + 8);
        const belowSignBit = lanes === 2 && coefficients.some(weight => weight < 0) &&
            coefficients.every((weight, i) => i % 2 !== 0 || Math.abs(weight) + Math.abs(coefficients[i + 1]) <= 128);
        return { xor, bias, belowSignBit, products: [...products].map(([factor, masks]) => ({
                factor, parts: [...masks].map(([shift, mask]) => ({ shift, mask })),
            })) };
    };
    const lo = half(0), hi = half(8);
    if (lo.products.length > 4 || hi.products.length > 4)
        return;
    return [lo, hi];
}
export function narrowedByteDot(args, method, halfwordConstructor) {
    if (args.length !== 2)
        return;
    const weights = [];
    let source;
    let unsigned = false;
    for (const [index, dot] of args.entries()) {
        if (!(dot instanceof CallExpression) || method(dot) !== "dot<i16>" || dot.args.length !== 2)
            return;
        const [left, right] = dot.args;
        const [extend, coeff] = left instanceof CallExpression && method(left)?.startsWith("extend_")
            ? [left, right] : [right, left];
        if (!(extend instanceof CallExpression) || extend.args.length !== 1 ||
            !(coeff instanceof CallExpression) || coeff.typeArguments?.length)
            return;
        const [input] = extend.args;
        if (!(input instanceof IdentifierExpression))
            return;
        const op = method(extend);
        if (index === 0) {
            source = input;
            unsigned = op === "extend_low<u8>";
            if (!unsigned && op !== "extend_low<i8>")
                return;
        }
        else if (source?.text !== input.text ||
            op !== (unsigned ? "extend_high<u8>" : "extend_high<i8>"))
            return;
        const splat = method(coeff) === "splat<i16>" && coeff.args.length === 1;
        const values = halfwordCoefficients(coeff, splat, halfwordConstructor);
        if (!values || values.some(weight => weight < -128 || weight > 127))
            return;
        weights.push(...values);
    }
    for (let i = 0; i < weights.length; i += 2) {
        const a = weights[i], b = weights[i + 1];
        if (unsigned ? Math.max(a, 0) + Math.max(b, 0) > 128 ||
            Math.min(a, 0) + Math.min(b, 0) < -128 : a === -128 && b === -128)
            return;
    }
    const plan = planByteDot(weights, 2, unsigned);
    return source && plan ? { source, plan } : undefined;
}
export function packedByteDotHalf(half, input, name, wordType, prefix) {
    if (!half.products.length)
        return { steps: "", value: "0" };
    const recentered = half.xor ? name + "biased" : input;
    const terms = half.products.map(({ factor, parts }) => {
        const selected = parts.map(({ shift, mask }) => {
            const value = shift ? `(${recentered} >> ${shift})` : recentered;
            return `(${value} & ${literal(mask)})`;
        });
        const group = selected.length === 1 ? selected[0] : `(${selected.join(" + ")})`;
        return factor === 1 ? group : `(${group} * ${factor})`;
    });
    const product = name + "products";
    const base = half.xor ? `const ${recentered} = ${input} ^ ${literal(half.xor)}; ` : "";
    const top = "0x8000800080008000";
    const value = half.belowSignBit ? `(((${product} | ${top}) - ${literal(half.bias)}) ^ ${top})`
        : half.bias ? `${prefix}.unbiasByteDot<${wordType}>(${product}, ${literal(half.bias)})` : product;
    return {
        steps: `${base}const ${product} = ${terms.join(" + ")};`,
        value,
    };
}
