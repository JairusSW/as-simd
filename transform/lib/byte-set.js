import { simdTarget } from "./target.js";
import { commonBytePredicates } from "./loop-constants.js";
import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { byteThresholdTable } from "./byte-threshold-table.js";
import { classifyByteRange, classifyFoldedRanges, classifyRotatedByteSet } from "./byte-range.js";
export const compareByte = new Map([
    [b.EqVecI8x16, (a, b) => a === b],
    [b.NeVecI8x16, (a, b) => a !== b],
    [b.GeSVecI8x16, (a, b) => (a ^ 128) >= (b ^ 128)],
    [b.LeSVecI8x16, (a, b) => (a ^ 128) <= (b ^ 128)],
    [b.GtSVecI8x16, (a, b) => (a ^ 128) > (b ^ 128)],
    [b.LtSVecI8x16, (a, b) => (a ^ 128) < (b ^ 128)],
    [b.GeUVecI8x16, (a, b) => a >= b],
    [b.LeUVecI8x16, (a, b) => a <= b],
    [b.GtUVecI8x16, (a, b) => a > b],
    [b.LtUVecI8x16, (a, b) => a < b],
]);
function operandWithConstant(expr, op, constant) {
    const n = b.getExpressionInfo(expr);
    if (n.id !== b.BinaryId || n.op !== op)
        return 0;
    for (const [value, other] of [
        [n.right, n.left],
        [n.left, n.right],
    ]) {
        const literal = b.getExpressionInfo(value);
        if (literal.id === b.ConstId && literal.value === constant)
            return other;
    }
    return 0;
}
function complementedMask(expr) {
    const low = operandWithConstant(expr, b.AndInt32, 65535);
    return low
        ? operandWithConstant(low, b.XorInt32, -1)
        : operandWithConstant(expr, b.XorInt32, 65535);
}
export class ByteSetRewriter {
    module;
    compactRotated;
    rotated = process.env["AS_SIMD_ROTATED_BYTE_SETS"];
    constructor(module, compactRotated = false) {
        this.module = module;
        this.compactRotated = compactRotated;
    }
    rewrite(expr) {
        if (expr && b.getExpressionId(expr) === b.BinaryId) {
            const root = b.getExpressionInfo(expr);
            if ([b.OrInt32, b.AndInt32, b.XorInt32, b.OrVec128, b.AndVec128].includes(root.op)) {
                const table = this.compileSet(root, expr);
                if (table)
                    return table;
            }
        }
        return expr;
    }
    compileSet(root, expr) {
        let budget = 80;
        const aliases = new Set();
        const operands = [];
        let comparisons = 0;
        const parse = (x) => {
            if (--budget < 0)
                return;
            const node = b.getExpressionInfo(x);
            if (node.id === b.UnaryId) {
                const mask = node;
                return mask.op === b.BitmaskVecI8x16 ? parse(mask.value) : undefined;
            }
            if (node.id !== b.BinaryId)
                return;
            const p = node;
            const intersect = p.op === b.AndInt32 || p.op === b.AndVec128;
            if (intersect || p.op === b.OrInt32 || p.op === b.OrVec128) {
                const a = parse(p.left);
                if (!a)
                    return;
                const c = parse(p.right);
                return c && a.map((v, i) => (intersect ? v && c[i] : v || c[i]));
            }
            const predicate = compareByte.get(p.op);
            if (!predicate)
                return;
            const k = integerSplat(this.module, p.right, 8);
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
        const inverse = root.type === b.i32 &&
            (simdTarget() === "x64" || commonBytePredicates()) &&
            process.env["AS_SIMD_COMPLEMENT_MASKS"] !== "0"
            ? complementedMask(expr)
            : 0;
        const original = parse(inverse || expr);
        const set = inverse ? original?.map((on) => !on) : original;
        if (!set || comparisons < 2 || !aliases.size)
            return 0;
        const m = this.module;
        const get = () => m.local.get(aliases.values().next().value, b.v128);
        const low = () => m.v128.and(get(), m.v128.const(Array(16).fill(15)));
        const table = Array.from({ length: 16 }, (_, i) => (i + 1) & 15);
        const members = set.flatMap((v, i) => (v ? [i] : []));
        let classified = 0;
        if (inverse) {
            const start = set[128];
            let edge = 1;
            while (edge < 256 && set[(edge + 128) & 255] === start)
                edge++;
            let end = edge;
            while (end < 256 && set[(end + 128) & 255] !== start)
                end++;
            if (edge < 256 && end === 256) {
                const threshold = m.v128.const(Array(16).fill((edge + 128) & 255));
                classified = start
                    ? m.i8x16.lt_s(get(), threshold)
                    : m.i8x16.ge_s(get(), threshold);
            }
        }
        if (!classified)
            classified = classifyByteRange(m, set, get);
        if (!classified && comparisons >= 4 && (this.rotated === "1" ||
            this.rotated === undefined && this.compactRotated && members.length <= 5))
            classified = classifyRotatedByteSet(m, members, get);
        if (!classified &&
            comparisons >= 4 &&
            commonBytePredicates() &&
            process.env["AS_SIMD_FOLDED_RANGES"] !== "0" &&
            (simdTarget() !== "arm64" ||
                process.env["AS_SIMD_FOLDED_RANGES"] === "1"))
            classified = classifyFoldedRanges(m, set, get);
        if (!classified && comparisons < 3)
            return 0;
        if (!classified &&
            new Set(members.map((i) => i & 15)).size === members.length) {
            for (const i of members)
                table[i & 15] = i;
            classified = m.i8x16.eq(get(), m.i8x16.swizzle(m.v128.const(table), low()));
        }
        else if (!classified &&
            comparisons >= 4 &&
            (simdTarget() === "x64" || commonBytePredicates()) &&
            process.env["AS_SIMD_ROW_THRESHOLDS"] !== "0") {
            classified = byteThresholdTable(m, set, get, root.type !== b.v128);
        }
        if (!classified &&
            (comparisons >= 4 ||
                process.env["AS_SIMD_SPARSE_KEYS"] === "aggressive") &&
            members.length <= 16 &&
            (simdTarget() === "x64" || commonBytePredicates()) &&
            process.env["AS_SIMD_SPARSE_KEYS"] !== "0") {
            classified = sparseByteTable(m, members, get);
        }
        if (!classified) {
            const rows = Array.from({ length: 16 }, (_, i) => set
                .slice(i * 16, i * 16 + 16)
                .reduce((bits, on, j) => bits | (Number(on) << j), 0));
            const unique = [...new Set(rows.filter(Boolean))];
            if (unique.length > 8 || comparisons < 5)
                return 0;
            const hi = rows.map((row) => (row ? 1 << unique.indexOf(row) : 0));
            const lo = Array.from({ length: 16 }, (_, i) => unique.reduce((bits, row, j) => bits | (((row >> i) & 1) << j), 0));
            const flags = m.v128.and(m.i8x16.swizzle(m.v128.const(lo), low()), m.i8x16.swizzle(m.v128.const(hi), m.i8x16.shr_u(get(), m.i32.const(4))));
            classified = m.i8x16.ne(flags, m.v128.const(Array(16).fill(0)));
        }
        const result = root.type === b.v128 ? classified : m.i8x16.bitmask(classified);
        return operands.length
            ? m.block(null, [...operands.map((x) => m.drop(x)), result], root.type)
            : result;
    }
}
function sparseByteTable(m, members, get) {
    for (const fold of [false, true]) {
        for (let shift = 1; shift <= 4; shift++) {
            const key = (x) => ((x >> shift) ^ (fold ? x : 0)) & 15;
            if (new Set(members.map(key)).size !== members.length)
                continue;
            const keys = Array(16).fill(0);
            keys[0] = fold ? 1 << shift : 255;
            for (const byte of members)
                keys[key(byte)] = byte;
            let indices = m.i16x8.shr_u(get(), m.i32.const(shift));
            if (fold)
                indices = m.v128.xor(get(), indices);
            indices = m.v128.and(indices, m.v128.const(Array(16).fill(15)));
            return m.i8x16.eq(get(), m.i8x16.swizzle(m.v128.const(keys), indices));
        }
    }
    return 0;
}
