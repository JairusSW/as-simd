import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
export function boundedSwizzle(m, expr) {
    const swizzle = b.getExpressionInfo(expr);
    if (swizzle.op !== b.SwizzleVecI8x16)
        return expr;
    const indices = b.getExpressionInfo(swizzle.right);
    let bounded = false;
    if (indices.id === b.BinaryId &&
        process.env["AS_SIMD_BOUNDED_SWIZZLES"] !== "shift") {
        const mask = indices;
        bounded =
            mask.op === b.AndVec128 &&
                [mask.right, mask.left].some((x) => (integerSplat(m, x, 8) ?? 255) < 16);
    }
    else if (indices.id === b.SIMDShiftId) {
        const shift = indices;
        const amount = b.getExpressionInfo(shift.shift);
        bounded =
            shift.op === b.ShrUVecI8x16 &&
                amount.id === b.ConstId &&
                typeof amount.value === "number" &&
                (amount.value & 7) >= 4;
    }
    if (!bounded)
        return expr;
    const raw = b;
    return raw._BinaryenBinary(m.ptr, b.RelaxedSwizzleVecI8x16, swizzle.left, swizzle.right);
}
