import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
function lowWords(expr) {
    const mask = b.getExpressionInfo(expr);
    if (mask.id === b.UnaryId) {
        const splat = mask;
        return splat.op === b.SplatVecI64x2 && integerConstantValue(splat.value, 64) === 0xffffffffn;
    }
    if (mask.id !== b.ConstId || mask.type !== b.v128)
        return false;
    return mask.value.every((x, i) => x === ((i & 4) ? 0 : 255));
}
export function lanePopcount(m, func, expr, inputs) {
    const mask = b.getExpressionInfo(expr);
    if (mask.op !== b.AndVec128)
        return expr;
    const sumExpr = lowWords(mask.right) ? mask.left : lowWords(mask.left) ? mask.right : 0;
    if (!sumExpr)
        return expr;
    const sum = b.getExpressionInfo(sumExpr);
    if (sum.id !== b.BinaryId || sum.op !== b.AddVecI64x2)
        return expr;
    const down = b.getExpressionInfo(sum.right);
    const words = b.getExpressionInfo(sum.left);
    if (words.id !== b.LocalSetId || !words.isTee || down.id !== b.SIMDShiftId ||
        down.op !== b.ShrUVecI64x2 || integerConstantValue(down.shift, 32) !== 32n)
        return expr;
    const read = b.getExpressionInfo(down.vec);
    if (read.id !== b.LocalGetId || read.index !== words.index)
        return expr;
    const wordSum = b.getExpressionInfo(words.value);
    if (wordSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI16x8ToI32x4, b.ExtAddPairwiseSVecI16x8ToI32x4].includes(wordSum.op))
        return expr;
    const halfSum = b.getExpressionInfo(wordSum.value);
    if (halfSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI8x16ToI16x8, b.ExtAddPairwiseSVecI8x16ToI16x8].includes(halfSum.op))
        return expr;
    const bits = b.getExpressionInfo(halfSum.value);
    if (bits.id !== b.UnaryId || bits.op !== b.PopcntVecI8x16)
        return expr;
    const api = b;
    const saved = api._BinaryenFunctionAddVar(func, b.v128);
    api._BinaryenUnarySetValue(halfSum.value, m.local.tee(saved, bits.value, b.v128));
    const count = (index) => m.i64.popcnt(m.i64x2.extract_lane(m.local.get(saved, b.v128), index));
    const result = m.block(null, [
        m.drop(sum.left),
        m.i64x2.replace_lane(m.i64x2.splat(count(0)), 1, count(1)),
    ], b.v128);
    inputs.set(result, saved);
    return result;
}
export function storeLanePopcounts(m, func, expr, inputs) {
    const store = b.getExpressionInfo(expr);
    const saved = inputs.get(store.value);
    if (saved === undefined || store.bytes !== 16 || store.isAtomic || store.offset < 0 ||
        store.offset > 0xfffffff7 || (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ||
        m.getMemoryInfo().shared)
        return expr;
    const block = b.getExpressionInfo(store.value);
    const api = b;
    const dst = api._BinaryenFunctionAddVar(func, b.i32);
    const write = (lane) => m.i64.store(store.offset + 8 * lane, Math.min(8, store.align), m.local.get(dst, b.i32), m.i64.popcnt(m.i64x2.extract_lane(m.local.get(saved, b.v128), lane)));
    return m.block(null, [m.local.set(dst, store.ptr), block.children[0], write(1), write(0)]);
}
