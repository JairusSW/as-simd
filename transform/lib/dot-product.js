import b from "assemblyscript/binaryen";
function signedLaneRange(expr) {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.LocalSetId && node.isTee)
        return signedLaneRange(node.value);
    if (node.id === b.UnaryId || node.id === b.SIMDLoadId) {
        switch (node.op) {
            case b.ExtendLowSVecI8x16ToVecI16x8:
            case b.ExtendHighSVecI8x16ToVecI16x8:
            case b.Load8x8SVec128:
                return [-128, 127];
            case b.ExtendLowUVecI8x16ToVecI16x8:
            case b.ExtendHighUVecI8x16ToVecI16x8:
            case b.Load8x8UVec128:
                return [0, 255];
            case b.SplatVecI16x8: {
                const scalar = b.getExpressionInfo(node.value);
                if (scalar.id === b.ConstId && typeof scalar.value === "number") {
                    const lane = (scalar.value << 16) >> 16;
                    return [lane, lane];
                }
            }
        }
    }
    return [-32768, 32767];
}
export function fusePairwiseProduct(module, reduction, expr) {
    const signed = reduction.op === b.ExtAddPairwiseSVecI16x8ToI32x4;
    if (!signed && reduction.op !== b.ExtAddPairwiseUVecI16x8ToI32x4)
        return expr;
    const mul = b.getExpressionInfo(reduction.value);
    if (mul.id !== b.BinaryId || mul.op !== b.MulVecI16x8)
        return expr;
    const [leftMin, leftMax] = signedLaneRange(mul.left);
    const [rightMin, rightMax] = signedLaneRange(mul.right);
    const products = [
        leftMin * rightMin,
        leftMin * rightMax,
        leftMax * rightMin,
        leftMax * rightMax,
    ];
    if (Math.min(...products) < (signed ? -32768 : 0) ||
        Math.max(...products) > (signed ? 32767 : 65535))
        return expr;
    return module.i32x4.dot_i16x8_s(mul.left, mul.right);
}
