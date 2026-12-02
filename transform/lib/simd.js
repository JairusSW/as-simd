import binaryen from "assemblyscript/binaryen";
const masks = new Set([
    binaryen.BitmaskVecI8x16,
    binaryen.BitmaskVecI16x8,
    binaryen.BitmaskVecI32x4,
    binaryen.BitmaskVecI64x2,
]);
export class SimdMaskRewriter {
    module;
    constructor(module) {
        this.module = module;
    }
    rewrites = 0;
    rewrite(expr) {
        if (binaryen.getExpressionId(expr) !== binaryen.BinaryId)
            return expr;
        const pair = binaryen.getExpressionInfo(expr);
        const vector = this.module.v128;
        const combine = pair.op === binaryen.OrInt32
            ? vector.or
            : pair.op === binaryen.AndInt32
                ? vector.and
                : pair.op === binaryen.XorInt32
                    ? vector.xor
                    : null;
        if (!combine ||
            binaryen.getExpressionId(pair.left) !== binaryen.UnaryId ||
            binaryen.getExpressionId(pair.right) !== binaryen.UnaryId)
            return expr;
        const left = binaryen.getExpressionInfo(pair.left);
        const right = binaryen.getExpressionInfo(pair.right);
        if (left.op !== right.op || !masks.has(left.op))
            return expr;
        const value = combine(left.value, right.value);
        this.rewrites++;
        switch (left.op) {
            case binaryen.BitmaskVecI8x16:
                return this.module.i8x16.bitmask(value);
            case binaryen.BitmaskVecI16x8:
                return this.module.i16x8.bitmask(value);
            case binaryen.BitmaskVecI32x4:
                return this.module.i32x4.bitmask(value);
            default:
                return this.module.i64x2.bitmask(value);
        }
    }
}
