import b from "assemblyscript/binaryen";
const maskWidths = new Map([
    [b.BitmaskVecI8x16, 8],
    [b.BitmaskVecI16x8, 16],
    [b.BitmaskVecI32x4, 32],
    [b.BitmaskVecI64x2, 64],
]);
const equalityWidths = new Map([
    [b.EqVecI8x16, 8],
    [b.EqVecI16x8, 16],
    [b.EqVecI32x4, 32],
    [b.EqVecI64x2, 64],
]);
export function wholeVectorEquality(m, expr) {
    const test = b.getExpressionInfo(expr);
    if (test.op !== b.EqInt32 && test.op !== b.NeInt32)
        return expr;
    const immediate = b.getExpressionId(test.right) === b.ConstId ? test.right : test.left;
    const full = b.getExpressionInfo(immediate);
    if (full.id !== b.ConstId)
        return expr;
    const mask = b.getExpressionInfo(immediate === test.right ? test.left : test.right);
    if (mask.id !== b.UnaryId)
        return expr;
    const bits = maskWidths.get(mask.op);
    if (!bits || full.value !== (1 << (128 / bits)) - 1)
        return expr;
    const compare = b.getExpressionInfo(mask.value);
    if (compare.id !== b.BinaryId || (equalityWidths.get(compare.op) ?? 0) < bits)
        return expr;
    const different = m.v128.any_true(m.v128.xor(compare.left, compare.right));
    return test.op === b.EqInt32 ? m.i32.eqz(different) : different;
}
