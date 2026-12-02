import b from "binaryen";
import { ExpressionRewriter } from "./visitor.js";
const compare = new Map([
    [b.EqVecI8x16, (a, b) => a === b],
    [b.GeUVecI8x16, (a, b) => a >= b],
    [b.LeUVecI8x16, (a, b) => a <= b],
    [b.GtUVecI8x16, (a, b) => a > b],
    [b.LtUVecI8x16, (a, b) => a < b],
]);
function splat(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.ConstId) {
        const bytes = n.value;
        if (Array.isArray(bytes) && bytes.every((x) => x === bytes[0]))
            return bytes[0];
    }
    if (n.id !== b.UnaryId || n.op !== b.SplatVecI8x16)
        return;
    const c = b.getExpressionInfo(n.value);
    if (c.id === b.ConstId && typeof c.value === "number")
        return c.value & 255;
    return undefined;
}
export class ByteSetRewriter extends ExpressionRewriter {
    rewrite(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.id !== b.UnaryId || n.op !== b.PopcntInt32)
            return expr;
        const aliases = new Set();
        const operands = [];
        let comparisons = 0;
        const parse = (x) => {
            const node = b.getExpressionInfo(x);
            if (node.id === b.BinaryId) {
                const p = node;
                if (p.op !== b.AndInt32 && p.op !== b.OrInt32)
                    return;
                const a = parse(p.left), c = parse(p.right);
                if (a && c)
                    return a.map((v, i) => (p.op === b.AndInt32 ? v && c[i] : v || c[i]));
                return;
            }
            const mask = node;
            if (mask.id !== b.UnaryId || mask.op !== b.BitmaskVecI8x16)
                return;
            const p = b.getExpressionInfo(mask.value);
            if (p.id !== b.BinaryId)
                return;
            const predicate = compare.get(p.op), k = splat(p.right);
            if (!predicate || k === undefined)
                return;
            let input = p.left;
            const defined = [];
            let v = b.getExpressionInfo(input);
            while (v.id === b.LocalSetId && v.isTee) {
                defined.push(v.index);
                input = v.value;
                v = b.getExpressionInfo(input);
            }
            if (comparisons &&
                (v.id !== b.LocalGetId || !aliases.has(v.index)))
                return;
            if (v.id === b.LocalGetId)
                aliases.add(v.index);
            for (const i of defined)
                aliases.add(i);
            if (defined.length)
                operands.push(p.left);
            comparisons++;
            return Array.from({ length: 256 }, (_, i) => predicate(i, k));
        };
        const set = parse(n.value);
        if (!set || comparisons < 3 || !aliases.size)
            return expr;
        const m = this.module;
        const get = () => m.local.get(aliases.values().next().value, b.v128);
        const low = () => m.v128.and(get(), m.v128.const(Array(16).fill(15)));
        const table = Array.from({ length: 16 }, (_, i) => (i + 1) & 15);
        const members = set.flatMap((v, i) => (v ? [i] : []));
        let classified;
        if (new Set(members.map((i) => i & 15)).size === members.length) {
            for (const i of members)
                table[i & 15] = i;
            classified = m.i8x16.eq(get(), m.i8x16.swizzle(m.v128.const(table), low()));
        }
        else {
            const rows = Array.from({ length: 16 }, (_, i) => set
                .slice(i * 16, i * 16 + 16)
                .reduce((bits, on, j) => bits | (Number(on) << j), 0));
            const unique = [...new Set(rows.filter(Boolean))];
            if (unique.length > 8 || comparisons < 5)
                return expr;
            const hi = rows.map((row) => (row ? 1 << unique.indexOf(row) : 0));
            const lo = Array.from({ length: 16 }, (_, i) => unique.reduce((bits, row, j) => bits | (((row >> i) & 1) << j), 0));
            const flags = m.v128.and(m.i8x16.swizzle(m.v128.const(lo), low()), m.i8x16.swizzle(m.v128.const(hi), m.i8x16.shr_u(get(), m.i32.const(4))));
            classified = m.i8x16.ne(flags, m.v128.const(Array(16).fill(0)));
        }
        const result = m.i32.popcnt(m.i8x16.bitmask(classified));
        return operands.length
            ? m.block(null, [...operands.map((x) => m.drop(x)), result], b.i32)
            : result;
    }
}
