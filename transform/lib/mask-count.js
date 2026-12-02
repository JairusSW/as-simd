import b from "assemblyscript/binaryen";
import { packedPredicate } from "./packed-predicate.js";
function countedSigns(expr) {
    const count = b.getExpressionInfo(expr);
    if (count.id !== b.UnaryId || count.op !== b.PopcntInt32)
        return 0;
    const mask = b.getExpressionInfo(count.value);
    return mask.id === b.UnaryId && mask.op === b.BitmaskVecI16x8
        ? mask.value
        : 0;
}
export function fuseMaskCounts(m, expr, func = 0) {
    const sum = b.getExpressionInfo(expr);
    if (sum.op !== b.AddInt32)
        return expr;
    const right = countedSigns(sum.right);
    if (!right)
        return expr;
    let left = countedSigns(sum.left), accumulator = 0;
    if (!left) {
        const partial = b.getExpressionInfo(sum.left);
        if (partial.id !== b.BinaryId || partial.op !== b.AddInt32)
            return expr;
        left = countedSigns(partial.right);
        if (!left)
            return expr;
        accumulator = partial.left;
    }
    const shared = process.env["AS_SIMD_PACK_PREDICATES"] !== "0" &&
        packedPredicate(m, func, left, right);
    const packed = shared || m.i8x16.narrow_i16x8_s(left, right);
    const count = m.i32.popcnt(m.i8x16.bitmask(packed));
    return accumulator ? m.i32.add(accumulator, count) : count;
}
