import b from "assemblyscript/binaryen";
import { compareByte } from "./byte-set.js";
import { integerSplat } from "./integer-splat.js";
const bitwise = new Map([
    [b.AndVec128, (a, c) => a & c], [b.OrVec128, (a, c) => a | c],
    [b.XorVec128, (a, c) => a ^ c], [b.AndNotVec128, (a, c) => a & ~c],
]);
export function scanByteTable(m, predicates) {
    let operations = 0;
    const input = Uint8Array.from({ length: 256 }, (_, byte) => byte);
    function evaluate(expr) {
        const info = b.getExpressionInfo(expr);
        const constant = integerSplat(m, expr, 8);
        if (constant !== undefined)
            return new Uint8Array(256).fill(constant);
        if (info.id === b.LoadId || info.id === b.LocalGetId || info.id === b.LocalSetId)
            return input;
        if (info.id === b.UnaryId && info.op === b.NotVec128) {
            operations++;
            return evaluate(info.value)?.map(byte => ~byte);
        }
        if (info.id !== b.BinaryId)
            return;
        const { op, left, right } = info;
        operations++;
        if (op === b.SwizzleVecI8x16) {
            const table = b.getExpressionInfo(left);
            if (table.id !== b.ConstId || !Array.isArray(table.value))
                return;
            const bytes = table.value;
            return evaluate(right)?.map(byte => byte < 16 ? bytes[byte] : 0);
        }
        const test = compareByte.get(op);
        const combine = bitwise.get(op);
        if (!test && !combine)
            return;
        const a = evaluate(left), c = a && evaluate(right);
        if (!a || !c)
            return;
        return test ? a.map((byte, i) => test(byte, c[i]) ? 255 : 0) :
            a.map((byte, i) => combine(byte, c[i]));
    }
    const low = Array(16).fill(0), high = Array(16).fill(0);
    const masks = [];
    let nextBit = 1;
    for (const predicate of predicates) {
        const values = evaluate(predicate);
        if (!values || values.some(value => value !== 0 && value !== 255))
            return;
        const rows = new Map();
        let mask = 0;
        for (let hi = 0; hi < 16; hi++) {
            let row = 0;
            for (let lo = 0; lo < 16; lo++)
                if (values[(hi << 4) | lo])
                    row |= 1 << lo;
            if (!row)
                continue;
            let bit = rows.get(row);
            if (bit === undefined) {
                if (nextBit === 256)
                    return;
                bit = nextBit;
                nextBit <<= 1;
                rows.set(row, bit);
                for (let lo = 0; lo < 16; lo++)
                    if (row & (1 << lo))
                        low[lo] |= bit;
                mask |= bit;
            }
            high[hi] |= bit;
        }
        masks.push(mask);
    }
    if (operations < 6 + 2 * masks.length)
        return;
    return { low, high, masks };
}
