import b from "assemblyscript/binaryen";
import { exactVectorIntegerRange } from "./exact-float-integer.js";
import { infinity, signedDyadic, signedRank, signBit } from "./float-bits.js";
import { immutableConstantInput } from "./integer-splat.js";
import { integerConstantValue } from "./swar.js";
const convert = new Map([
    [b.ConvertSInt32ToFloat32, { width: 32, signed: true, vector: false, float: 32 }],
    [b.ConvertUInt32ToFloat32, { width: 32, signed: false, vector: false, float: 32 }],
    [b.ConvertSInt64ToFloat32, { width: 64, signed: true, vector: false, float: 32 }],
    [b.ConvertUInt64ToFloat32, { width: 64, signed: false, vector: false, float: 32 }],
    [b.ConvertSInt32ToFloat64, { width: 32, signed: true, vector: false, float: 64 }],
    [b.ConvertUInt32ToFloat64, { width: 32, signed: false, vector: false, float: 64 }],
    [b.ConvertSInt64ToFloat64, { width: 64, signed: true, vector: false, float: 64 }],
    [b.ConvertUInt64ToFloat64, { width: 64, signed: false, vector: false, float: 64 }],
    [b.ConvertSVecI32x4ToVecF32x4, { width: 32, signed: true, vector: true, float: 32 }],
    [b.ConvertUVecI32x4ToVecF32x4, { width: 32, signed: false, vector: true, float: 32 }],
    [b.ConvertLowSVecI32x4ToVecF64x2, { width: 32, signed: true, vector: true, float: 64 }],
    [b.ConvertLowUVecI32x4ToVecF64x2, { width: 32, signed: false, vector: true, float: 64 }],
]);
export function readIntegerConversion(ref, floatWidth) {
    const node = b.getExpressionInfo(ref);
    if (node.id !== b.UnaryId)
        return;
    const conversion = convert.get(node.op);
    return conversion?.float === floatWidth ? { ...conversion, input: node.value } : undefined;
}
function firstInteger(format, rank, strict, domain) {
    const inf = infinity(format);
    if (strict && rank === inf)
        return domain[1] + 1n;
    const upper = strict ? rank + 1n : rank;
    if (upper === -inf)
        return domain[0];
    const a = signedDyadic(upper - 1n, format), c = signedDyadic(upper, format);
    const exponent = Math.min(a.exponent, c.exponent);
    const sum = (a.mantissa << BigInt(a.exponent - exponent)) + (c.mantissa << BigInt(c.exponent - exponent));
    const shift = BigInt(exponent - 1);
    const floor = shift >= 0n ? sum << shift : sum >> -shift;
    const exact = shift >= 0n || (floor << -shift) === sum;
    return exact && (upper & 1n) === 0n ? floor : floor + 1n;
}
function interval(format, bits, predicate, domain) {
    const rank = signedRank(bits, signBit(format));
    const [min, max] = domain;
    const inf = infinity(format);
    if (rank < -inf || rank > inf)
        return [1n, 0n];
    const lo = predicate < 2 ? min : firstInteger(format, rank, predicate === 2, domain);
    const hi = predicate === 2 || predicate === 3 ? max : firstInteger(format, rank, predicate !== 0, domain) - 1n;
    return [lo < min ? min : lo, hi > max ? max : hi];
}
export function emitIntegerFloatComparison(m, format, conversion, constants, predicate) {
    const domain = integerDomain(conversion);
    return emitIntegerRanges(m, format, conversion, domain, constants.map(value => interval(format, value, predicate, domain)), predicate === 5);
}
function integerDomain({ width, signed }) {
    const sign = 1n << BigInt(width - 1);
    return signed ? [-sign, sign - 1n] : [0n, 2n * sign - 1n];
}
const scalarExtensions = new Map([
    [b.ExtendS8Int32, 8], [b.ExtendS16Int32, 16], [b.ExtendS8Int64, 8],
    [b.ExtendS16Int64, 16], [b.ExtendS32Int64, 32], [b.ExtendSInt32, 32],
]);
function boundedInteger(m, input, conversion, depth = 4) {
    const domain = integerDomain(conversion);
    const { width, signed, vector } = conversion;
    if (vector) {
        const range = exactVectorIntegerRange(m, input, signed);
        return range ? [BigInt(range[0]), BigInt(range[1])] : domain;
    }
    if (!depth)
        return domain;
    const ref = immutableConstantInput(m, input);
    const literal = integerConstantValue(ref, width);
    if (literal !== null) {
        const value = signed ? BigInt.asIntN(width, literal) : literal;
        return [value, value];
    }
    const range = (bits, negative) => negative ? [-(1n << BigInt(bits - 1)), (1n << BigInt(bits - 1)) - 1n] : [0n, (1n << BigInt(bits)) - 1n];
    const node = b.getExpressionInfo(ref);
    if (node.id === b.LocalSetId && node.isTee)
        return boundedInteger(m, node.value, conversion, depth - 1);
    if (node.id === b.LoadId) {
        const { bytes, isSigned } = node;
        if (bytes * 8 < width && (!isSigned || signed))
            return range(bytes * 8, isSigned);
    }
    if (node.id === b.UnaryId) {
        const { op } = node;
        if (op === b.ExtendUInt32)
            return range(32, false);
        const bits = scalarExtensions.get(op);
        if (bits && signed)
            return range(bits, true);
    }
    if (node.id === b.BinaryId) {
        const { op, left, right } = node;
        if (op === b.AndInt32 || op === b.AndInt64) {
            const mask = integerConstantValue(right, width) ?? integerConstantValue(left, width);
            if (mask !== null && mask <= domain[1])
                return [0n, mask];
        }
        if (op === b.ShrUInt32 || op === b.ShrUInt64 || signed && (op === b.ShrSInt32 || op === b.ShrSInt64)) {
            const distance = integerConstantValue(right, width);
            const shift = distance === null ? 0 : Number(distance & BigInt(width - 1));
            if (shift)
                return range(width - shift, op === b.ShrSInt32 || op === b.ShrSInt64);
        }
    }
    return domain;
}
export function emitIntegerOperandComparison(m, format, left, right, predicate) {
    const a = readIntegerConversion(left, format.width), c = readIntegerConversion(right, format.width);
    if (!a || !c || a.vector !== c.vector)
        return;
    const precision = 1n << BigInt(format.fraction + 1);
    const aBounds = boundedInteger(m, a.input, a), cBounds = boundedInteger(m, c.input, c);
    if (aBounds[0] < -precision || cBounds[0] < -precision || aBounds[1] > precision || cBounds[1] > precision)
        return;
    const width = Math.max(a.width, c.width);
    let signed = a.signed;
    if (a.signed !== c.signed) {
        const negative = a.signed ? aBounds[0] : cBounds[0];
        const positive = a.signed ? cBounds[1] : aBounds[1];
        signed = negative < 0n;
        if (signed && positive >= (1n << BigInt(width - 1)))
            return;
    }
    const input = (cast) => cast.width === width ? cast.input :
        cast.signed ? m.i64.extend_s(cast.input) : m.i64.extend_u(cast.input);
    const ops = a.vector ? m.i32x4 : width === 32 ? m.i32 : m.i64;
    const compare = predicate === 4 ? ops.eq : predicate === 5 ? ops.ne : signed ?
        [ops.lt_s, ops.le_s, ops.gt_s, ops.ge_s][predicate] : [ops.lt_u, ops.le_u, ops.gt_u, ops.ge_u][predicate];
    const mask = compare(input(a), input(c));
    return a.vector && format.width === 64 ? m.i64x2.extend_low_i32x4_s(mask) : mask;
}
export function emitIntegerFloatIntersection(m, format, conversion, left, right) {
    const domain = integerDomain(conversion);
    const comparisons = left.values.map((value, lane) => {
        const [a, b] = interval(format, value, left.predicate, domain);
        const [c, d] = interval(format, right.values[lane], right.predicate, domain);
        return [a > c ? a : c, b < d ? b : d];
    });
    return emitIntegerRanges(m, format, conversion, domain, comparisons, false);
}
function emitIntegerRanges(m, format, conversion, [min, max], comparisons, invert) {
    const { width, signed, vector, input } = conversion;
    const vectorLiteral = (values) => {
        const bytes = new Uint8Array(16);
        const view = new DataView(bytes.buffer);
        values.forEach((word, lane) => view.setUint32(lane * 4, Number(BigInt.asUintN(32, word)), true));
        return m.v128.const([...bytes]);
    };
    const constant = (value) => m.block(null, [m.drop(input),
        vector ? vectorLiteral(new Array(4).fill(value ? -1n : 0n)) : m.i32.const(Number(value))], vector ? b.v128 : b.i32);
    const empty = ([lo, hi]) => lo > hi;
    if (comparisons.every(empty))
        return constant(invert);
    if (comparisons.every(([lo, hi]) => lo === min && hi === max))
        return constant(!invert);
    const lanes = comparisons.map(pair => empty(pair) ? [min, min] : pair);
    const integer = vector ? m.i32x4 : width === 32 ? m.i32 : m.i64;
    const imm = (values) => vector ? vectorLiteral(values) :
        width === 32 ? m.i32.const(Number(BigInt.asIntN(32, values[0]))) : m.i64.const(BigInt.asIntN(64, values[0]));
    const lower = imm(lanes.map(([lo]) => lo)), upper = imm(lanes.map(([, hi]) => hi));
    let mask;
    if (lanes.every(([lo, hi]) => lo === hi))
        mask = integer.eq(input, lower);
    else if (lanes.every(([lo]) => lo === min))
        mask = signed ? integer.le_s(input, upper) : integer.le_u(input, upper);
    else if (lanes.every(([, hi]) => hi === max))
        mask = signed ? integer.ge_s(input, lower) : integer.ge_u(input, lower);
    else
        mask = integer.le_u(integer.sub(input, lower), imm(lanes.map(([lo, hi]) => hi - lo)));
    if (vector && comparisons.some(empty))
        mask = m.v128.and(mask, vectorLiteral(comparisons.map(pair => empty(pair) ? 0n : -1n)));
    if (vector && format.width === 64)
        mask = m.i64x2.extend_low_i32x4_s(mask);
    if (!invert)
        return mask;
    return vector ? m.v128.not(mask) : m.i32.eqz(mask);
}
