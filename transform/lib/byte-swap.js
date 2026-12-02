import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
function binary(expr, op) {
    const n = b.getExpressionInfo(expr);
    return n.id === b.BinaryId && n.op === op ? n : undefined;
}
function get(expr, index) {
    const n = b.getExpressionInfo(expr);
    return n.id === b.LocalGetId && n.index === index;
}
function maskBytes(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.ConstId && n.type === b.v128)
        return n.value;
    if (n.id !== b.UnaryId || n.op !== b.SplatVecI64x2)
        return;
    const mask = integerConstantValue(n.value, 64);
    if (mask === null)
        return;
    return Array.from({ length: 16 }, (_, i) => Number((mask >> BigInt((i & 7) * 8)) & 255n));
}
export function shuffleByteSwap(m, expr) {
    const block = b.getExpressionInfo(expr);
    if (block.type !== b.v128 || block.children.length !== 2)
        return 0;
    const [save, result] = block.children;
    const delta = b.getExpressionInfo(save);
    if (delta.id !== b.LocalSetId)
        return 0;
    const masked = binary(delta.value, b.AndVec128);
    const outer = binary(result, b.XorVec128);
    if (!masked || !outer)
        return 0;
    const diff = binary(masked.left, b.XorVec128);
    const both = binary(outer.right, b.XorVec128);
    if (!diff || !both || !get(both.left, delta.index))
        return 0;
    const x = b.getExpressionInfo(diff.left);
    if ((x.id !== b.LocalGetId && x.id !== b.LocalSetId) ||
        x.index === delta.index ||
        !get(outer.left, x.index))
        return 0;
    const down = b.getExpressionInfo(diff.right);
    const up = b.getExpressionInfo(both.right);
    if (down.id !== b.SIMDShiftId ||
        down.op !== b.ShrUVecI64x2 ||
        !get(down.vec, x.index) ||
        up.id !== b.SIMDShiftId ||
        up.op !== b.ShlVecI64x2 ||
        !get(up.vec, delta.index))
        return 0;
    const k = b.getExpressionInfo(down.shift);
    let distance;
    if (k.id === b.LocalSetId && get(up.shift, k.index)) {
        distance = integerConstantValue(k.value, 32);
    }
    else {
        distance = integerConstantValue(down.shift, 32);
        if (integerConstantValue(up.shift, 32) !== distance)
            return 0;
    }
    if (distance === null)
        return 0;
    const shift = Number(distance & 63n);
    if (!shift || shift % 8)
        return 0;
    const mask = maskBytes(masked.right);
    if (!mask)
        return 0;
    const indices = Array.from({ length: 16 }, (_, i) => i);
    for (let i = 0; i < 16; i++) {
        if (!mask[i])
            continue;
        const partner = i + (shift >>> 3);
        if (mask[i] !== 255 || i >>> 3 !== partner >>> 3 || mask[partner])
            return 0;
        indices[i] = partner;
        indices[partner] = i;
    }
    const raw = b;
    raw._BinaryenBlockSetChildAt(expr, 1, m.i8x16.shuffle(m.local.get(x.index, b.v128), m.local.get(x.index, b.v128), indices));
    return expr;
}
