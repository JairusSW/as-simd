import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const widths = [
    { bits: 8, ops: [b.LtSVecI8x16, b.LeSVecI8x16, b.GtSVecI8x16, b.GeSVecI8x16] },
    { bits: 16, ops: [b.LtSVecI16x8, b.LeSVecI16x8, b.GtSVecI16x8, b.GeSVecI16x8] },
    { bits: 32, ops: [b.LtSVecI32x4, b.LeSVecI32x4, b.GtSVecI32x4, b.GeSVecI32x4] },
];
function bound(m, expr) {
    if (b.getExpressionId(expr) !== b.BinaryId)
        return;
    const { left, right, op } = b.getExpressionInfo(expr);
    const width = widths.find(w => w.ops.includes(op));
    if (!width)
        return;
    let kind = width.ops.indexOf(op);
    const reversed = integerSplat(m, left, width.bits) !== undefined;
    const variable = reversed ? right : left;
    const literal = reversed ? left : right;
    if (reversed)
        kind ^= 2;
    const local = b.getExpressionInfo(variable);
    if (b.getExpressionType(variable) !== b.v128 || (local.id !== b.LocalGetId &&
        (local.id !== b.LocalSetId || !local.isTee)))
        return;
    const raw = integerSplat(m, literal, width.bits);
    if (raw === undefined)
        return;
    const sign = 2 ** (width.bits - 1);
    const value = raw < sign ? raw : raw - 2 * sign;
    const lower = kind >= 2;
    const inclusive = (kind & 1) !== 0;
    return {
        bits: width.bits,
        index: local.index,
        variable,
        readsLocal: local.id === b.LocalGetId,
        lower,
        value: inclusive ? value : value + (lower ? 1 : -1),
    };
}
export function fuseVectorSignedRange(m, expr) {
    const { op, left, right } = b.getExpressionInfo(expr);
    if (op !== b.AndVec128)
        return expr;
    const a = bound(m, left);
    const c = bound(m, right);
    if (!a || !c || a.bits !== c.bits || a.index !== c.index || a.lower === c.lower || !c.readsLocal)
        return expr;
    const lower = a.lower ? a.value : c.value;
    const upper = a.lower ? c.value : a.value;
    const sign = 2 ** (a.bits - 1);
    const length = upper - lower + 1;
    if (lower < -sign || upper >= sign || length <= 0 || length >= 2 * sign)
        return expr;
    const lanes = a.bits === 8 ? m.i8x16 : a.bits === 16 ? m.i16x8 : m.i32x4;
    const constant = (value) => {
        const bytes = Array.from({ length: 16 }, (_, i) => (value >>> (8 * (i % (a.bits / 8)))) & 255);
        return m.v128.const(bytes);
    };
    const biased = lower === -sign ? a.variable : lanes.add(a.variable, constant(-sign - lower));
    return lanes.lt_s(biased, constant(length - sign));
}
