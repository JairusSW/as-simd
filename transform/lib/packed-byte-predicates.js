import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
const inputs = Array.from({ length: 256 }, (_, byte) => byte);
const byteSplat = 0x0101010101010101n;
function repeatedByte(expr) {
    const value = integerConstantValue(expr, 64);
    if (value === null)
        return;
    const byte = value & 255n;
    return value === byte * byteSplat ? Number(byte) : undefined;
}
function isShift(op) {
    return op === b.ShlInt64 || op === b.ShrUInt64;
}
export function packedBytePredicate(masks) {
    const temps = new Map();
    let budget = 256;
    function shifted({ left, right, op }, mask) {
        const count = integerConstantValue(right, 64);
        if (count === null)
            return;
        const shift = Number(count & 63n);
        if (shift >= 8)
            return;
        const source = evaluate(left);
        if (!source)
            return;
        const low = (1 << shift) - 1;
        const high = 255 ^ (255 >>> shift);
        const leftward = op === b.ShlInt64;
        const overlap = leftward ? (mask & low) << (8 - shift) : (mask & high) >>> (8 - shift);
        if (overlap && source.values.some(byte => (byte & overlap) !== 0))
            return;
        const values = source.values.map(byte => (leftward ? byte << shift : byte >>> shift) & mask);
        return { values, offset: source.offset };
    }
    function evaluate(expr) {
        if (--budget < 0)
            return;
        const info = b.getExpressionInfo(expr);
        if (info.type !== b.i64)
            return;
        switch (info.id) {
            case b.ConstId: {
                const byte = repeatedByte(expr);
                return byte === undefined ? undefined : { values: inputs.map(() => byte) };
            }
            case b.LoadId: {
                const load = info;
                if (load.bytes !== 8 || load.isAtomic || (load.offset !== 0 && load.offset !== 8))
                    return;
                return { values: inputs, offset: load.offset };
            }
            case b.LocalSetId: {
                const tee = info;
                const fn = evaluate(tee.value);
                if (fn)
                    temps.set(tee.index, fn);
                return fn;
            }
            case b.LocalGetId:
                return temps.get(info.index);
            case b.BinaryId: {
                const node = info;
                const { left, right, op } = node;
                if (isShift(op))
                    return shifted(node, 255);
                if (op === b.AndInt64) {
                    for (const [constant, input] of [[left, right], [right, left]]) {
                        const byte = repeatedByte(constant);
                        if (byte === undefined || b.getExpressionId(input) !== b.BinaryId)
                            continue;
                        const shift = b.getExpressionInfo(input);
                        if (isShift(shift.op))
                            return shifted(shift, byte);
                    }
                }
                if (op !== b.AndInt64 && op !== b.OrInt64 && op !== b.XorInt64 &&
                    op !== b.AddInt64 && op !== b.SubInt64)
                    return;
                const a = evaluate(left);
                const d = evaluate(right);
                if (!a || !d || (a.offset !== undefined && d.offset !== undefined && a.offset !== d.offset))
                    return;
                const values = a.values.map((x, i) => {
                    const y = d.values[i];
                    if (op === b.AndInt64)
                        return x & y;
                    if (op === b.OrInt64)
                        return x | y;
                    if (op === b.XorInt64)
                        return x ^ y;
                    return op === b.AddInt64 ? x + y : x - y;
                });
                if (values.some(x => x < 0 || x > 255))
                    return;
                return { values, offset: a.offset ?? d.offset };
            }
            default:
                return;
        }
    }
    const first = evaluate(masks[0]);
    const second = evaluate(masks[1]);
    if (first?.offset === undefined || second?.offset === undefined || first.offset === second.offset ||
        !first.values.every((value, i) => value === second.values[i] && (value === 0 || value === 128)))
        return;
    return new Set(inputs.filter(byte => first.values[byte] === 128));
}
