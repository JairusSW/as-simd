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
function safeIndices(m, expr, signed) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.SIMDShiftId) {
        const shift = n;
        const amount = b.getExpressionInfo(shift.shift);
        if (amount.id !== b.ConstId || typeof amount.value !== "number")
            return false;
        const bits = amount.value & 7;
        return ((shift.op === b.ShrUVecI8x16 && bits >= 4) ||
            (signed && shift.op === b.ShrSVecI8x16 && bits >= 3));
    }
    if (process.env["AS_SIMD_BOUNDED_SWIZZLES"] === "shift")
        return false;
    if (n.id === b.BinaryId) {
        const op = n;
        if (op.op === b.AndVec128 || (signed && op.op === b.OrVec128)) {
            for (const operand of [op.left, op.right]) {
                const bytes = literal(m, operand);
                if (!bytes)
                    continue;
                if (op.op === b.AndVec128 &&
                    bytes.every((x) => (x & (signed ? 0x70 : 0xf0)) === 0))
                    return true;
                if (op.op === b.OrVec128 && bytes.every((x) => (x & 0x80) !== 0))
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
