import { CallExpression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
import { signedDotLiteral } from "./word-halfword-dot.js";
function coefficientsFor(bytes, additive) {
    const coefficients = [...bytes];
    for (const bit of [1, 2, 4, 8])
        for (let i = 0; i < 16; i++)
            if (i & bit)
                coefficients[i] = additive ? coefficients[i] - coefficients[i ^ bit] :
                    coefficients[i] ^ coefficients[i ^ bit];
    return coefficients;
}
function cost(coefficients) {
    return coefficients.reduce((total, value, index) => {
        if (!value)
            return total;
        const magnitude = Math.abs(value);
        return total + 1 + Number(index !== 0 && (magnitude & (magnitude - 1)) !== 0) + Number(value < 0);
    }, 0);
}
export function planNibbleLookup(table) {
    if (!(table instanceof CallExpression) || table.typeArguments?.length || table.args.length !== 16 ||
        !(table.expression instanceof IdentifierExpression) || table.expression.text !== "i8x16")
        return;
    const bytes = [];
    for (const lane of table.args) {
        const byte = signedDotLiteral(lane);
        if (byte === undefined || byte < -128 || byte > 255)
            return;
        bytes.push(byte & 255);
    }
    if (bytes.every((byte, i) => byte === (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1) + (i >> 3)))
        return { kind: "popcount" };
    const bias = bytes[0];
    const threshold = bytes.findIndex((byte, i) => byte !== bias + i);
    if (threshold < 0)
        return { kind: "ordinal", bias, threshold: 0, bump: 0 };
    const bump = bytes[threshold] - bias - threshold;
    if (bump > 0 && bytes.slice(threshold).every((byte, i) => byte === bias + threshold + i + bump))
        return { kind: "ordinal", bias, threshold, bump };
    const xor = coefficientsFor(bytes, false);
    const sum = coefficientsFor(bytes, true);
    sum[0] += sum.slice(1).reduce((bias, coefficient) => bias + Math.min(0, coefficient), 0);
    const additive = sum[0] >= 0 && cost(sum) <= cost(xor);
    return { kind: "polynomial", coefficients: additive ? sum : xor, additive };
}
const repeatedByte = (byte) => `u64(0x${(BigInt(byte) * 0x0101010101010101n).toString(16)})`;
export function packedNibbleLookup(plan, input, name, bounded, shift) {
    const steps = [];
    const nibbleIndex = () => shift ? `((${input} >> ${shift}) & ${repeatedByte(255 >> shift)})` :
        bounded ? input : `(${input} & 0x0f0f0f0f0f0f0f0f)`;
    let result;
    switch (plan.kind) {
        case "ordinal": {
            const nibble = name + "index";
            const bias = plan.bias ? " + " + repeatedByte(plan.bias) : "";
            steps.push(`const ${nibble}: u64 = ${nibbleIndex()};`);
            result = nibble + bias;
            if (plan.bump) {
                const carry = name + "carry";
                steps.push(`const ${carry}: u64 = ((${nibble} + ${repeatedByte(128 - plan.threshold)}) >> 7) & 0x0101010101010101;`);
                result += ` + ${carry} * ${plan.bump}`;
            }
            break;
        }
        case "popcount": {
            const nibble = nibbleIndex();
            const pairs = name + "pairs";
            steps.push(`const ${pairs}: u64 = ${nibble} - ((${nibble} >> 1) & 0x0505050505050505);`);
            result = `(${pairs} & 0x0303030303030303) + ((${pairs} >> 2) & 0x0303030303030303)`;
            break;
        }
        case "polynomial":
            result = polynomial(plan, input, name, shift, steps);
            break;
    }
    if (!bounded && result !== "0") {
        const invalid = name + "bad";
        steps.push(`const ${invalid}: u64 = ((((${input} >> 4) & 0x0f0f0f0f0f0f0f0f) + 0x7f7f7f7f7f7f7f7f) >> 7) & 0x0101010101010101;`);
        result = `(${result}) & ~(${invalid} * 255)`;
    }
    steps.push(`const ${name}: u64 = ${result};`);
    return steps.join(" ");
}
function polynomial({ coefficients, additive }, input, name, shift, steps) {
    const products = new Map();
    function product(bits) {
        const known = products.get(bits);
        if (known)
            return known;
        const term = name + "p" + bits;
        const last = bits & -bits;
        const plane = bits === last
            ? `(${input} >> ${shift + Math.log2(last)}) & 0x0101010101010101`
            : `${product(bits ^ last)} & ${product(last)}`;
        steps.push(`const ${term}: u64 = ${plane};`);
        products.set(bits, term);
        return term;
    }
    const terms = coefficients.flatMap((coefficient, index) => {
        if (!coefficient)
            return [];
        if (!index)
            return [repeatedByte(coefficient)];
        const live = index < (1 << Math.min(4, 8 - shift));
        if (!live)
            return coefficient < 0 ? [repeatedByte(-coefficient)] : [];
        const plane = coefficient < 0 ? `(${product(index)} ^ 0x0101010101010101)` : product(index);
        const magnitude = Math.abs(coefficient);
        return [magnitude === 1 ? plane : `(${plane} * ${magnitude})`];
    });
    return terms.join(additive ? " + " : " ^ ") || "0";
}
