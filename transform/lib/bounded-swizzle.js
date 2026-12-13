import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
function literal(m, expr) {
    let value = b.getExpressionInfo(expr);
    if (value.id === b.GlobalGetId) {
        const global = b.getGlobalInfo(m.getGlobal(value.name));
        if (global.mutable || !global.init)
            return;
        value = b.getExpressionInfo(global.init);
    }
    if (value.id !== b.ConstId) {
        const splat = integerSplat(m, expr, 8);
        return splat === undefined ? undefined : [splat];
    }
    const bytes = value.value;
    return Array.isArray(bytes) ? bytes : undefined;
}
export function composeSwizzles(m, expr) {
    let current = b.getExpressionInfo(expr);
    if (current.op !== b.SwizzleVecI8x16 ||
        b.getExpressionId(current.left) !== b.BinaryId ||
        b.getExpressionInfo(current.left).op !== b.SwizzleVecI8x16)
        return 0;
    let mask;
    let depth = 0;
    while (current.id === b.BinaryId && current.op === b.SwizzleVecI8x16) {
        const bytes = literal(m, current.right);
        if (!bytes)
            break;
        const indices = mask ?? Array.from({ length: 16 }, (_, i) => i);
        mask = indices.map((i) => (i < 16 ? bytes[i % bytes.length] : 255));
        depth++;
        expr = current.left;
        current = b.getExpressionInfo(expr);
    }
    if (depth < 2 || !mask)
        return 0;
    if (mask.every((value, i) => value === i))
        return expr;
    if (process.env["AS_SIMD_PERMUTATIONS"] !== "shuffle")
        return m.i8x16.swizzle(expr, m.v128.const(mask));
    return m.i8x16.shuffle(expr, m.v128.const(new Array(16).fill(0)), mask.map((i) => Math.min(i, 16)));
}
const unsignedShiftWidths = new Map([
    [b.ShrUVecI8x16, 8], [b.ShrUVecI16x8, 16],
    [b.ShrUVecI32x4, 32], [b.ShrUVecI64x2, 64],
]);
const signedShiftWidths = new Map([
    [b.ShrSVecI8x16, 8], [b.ShrSVecI16x8, 16],
    [b.ShrSVecI32x4, 32], [b.ShrSVecI64x2, 64],
]);
function safeIndices(m, expr, signed) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.SIMDShiftId) {
        const shift = n;
        const amount = b.getExpressionInfo(shift.shift);
        if (amount.id !== b.ConstId || typeof amount.value !== "number")
            return false;
        const unsigned = unsignedShiftWidths.get(shift.op);
        if (unsigned !== undefined)
            return (amount.value & (unsigned - 1)) >= unsigned - 4;
        const width = signed ? signedShiftWidths.get(shift.op) : undefined;
        return width !== undefined && (amount.value & (width - 1)) >= width - 5;
    }
    if (process.env["AS_SIMD_BOUNDED_SWIZZLES"] === "shift")
        return false;
    if (n.id === b.BinaryId) {
        const op = n;
        if (op.op === b.AndVec128 || op.op === b.MinUVecI8x16 ||
            (signed && (op.op === b.OrVec128 || op.op === b.MinSVecI8x16 || op.op === b.MaxUVecI8x16))) {
            for (const operand of [op.left, op.right]) {
                const bytes = literal(m, operand);
                if (!bytes)
                    continue;
                if (op.op === b.AndVec128 &&
                    bytes.every((x) => (x & (signed ? 0x70 : 0xf0)) === 0))
                    return true;
                if (op.op === b.OrVec128 && bytes.every((x) => (x & 0x80) !== 0))
                    return true;
                if (op.op === b.MinUVecI8x16 && bytes.every(x => x < 16))
                    return true;
                if (op.op === b.MaxUVecI8x16 && bytes.every(x => x >= 128))
                    return true;
                if (op.op === b.MinSVecI8x16 && bytes.every(x => x < 16 || x >= 128))
                    return true;
            }
        }
    }
    if (!signed)
        return false;
    return literal(m, expr)?.every((x) => x < 16 || x >= 128) ?? false;
}
export function boundedSwizzle(m, expr) {
    const swizzle = b.getExpressionInfo(expr);
    if (swizzle.op !== b.SwizzleVecI8x16)
        return expr;
    const signed = process.env["AS_SIMD_SIGNED_SWIZZLES"] !== "0";
    if (!safeIndices(m, swizzle.right, signed))
        return expr;
    const raw = b;
    return raw._BinaryenBinary(m.ptr, b.RelaxedSwizzleVecI8x16, swizzle.left, swizzle.right);
}
