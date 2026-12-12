import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const raw = b;
const lanes = [
    { width: 8, shift: b.ShrSVecI8x16, lt: b.LtSVecI8x16, gt: b.GtSVecI8x16, sub: b.SubVecI8x16, add: b.AddVecI8x16 },
    { width: 16, shift: b.ShrSVecI16x8, lt: b.LtSVecI16x8, gt: b.GtSVecI16x8, sub: b.SubVecI16x8, add: b.AddVecI16x8 },
    { width: 32, shift: b.ShrSVecI32x4, lt: b.LtSVecI32x4, gt: b.GtSVecI32x4, sub: b.SubVecI32x4, add: b.AddVecI32x4 },
    { width: 64, shift: b.ShrSVecI64x2, lt: b.LtSVecI64x2, gt: b.GtSVecI64x2, sub: b.SubVecI64x2, add: b.AddVecI64x2 },
];
function shiftCount(expr, depth = 0) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.ConstId)
        return n.value;
    if (depth >= 4 || n.id !== b.BinaryId)
        return;
    const { op, left, right } = n;
    const a = shiftCount(left, depth + 1), c = shiftCount(right, depth + 1);
    if (a === undefined || c === undefined)
        return;
    if (op === b.MulInt32)
        return Math.imul(a, c);
    if (op === b.SubInt32)
        return (a - c) | 0;
    if (op === b.AddInt32)
        return (a + c) | 0;
    return undefined;
}
function reads(expr, index) {
    const n = b.getExpressionInfo(expr);
    return n.id === b.LocalGetId && n.index === index;
}
function isSplat(m, expr, width, value) {
    if (width !== 64)
        return integerSplat(m, expr, width) === value;
    const node = b.getExpressionInfo(expr);
    if (node.id === b.ConstId) {
        const bytes = node.value;
        return Array.isArray(bytes) && bytes.every((byte, i) => byte === (i % 8 ? 0 : value));
    }
    if (node.id !== b.UnaryId || node.op !== b.SplatVecI64x2)
        return false;
    const scalar = b.getExpressionInfo(node.value);
    return scalar.id === b.ConstId && scalar.type === b.i64 &&
        scalar.value === BigInt(value);
}
function signMask(m, expr) {
    const info = b.getExpressionInfo(expr);
    if (info.id === b.SIMDShiftId) {
        const shift = info;
        const shape = lanes.find(lane => lane.shift === shift.op);
        if (!shape)
            return;
        const count = shiftCount(shift.shift);
        if (count !== undefined && (count & (shape.width - 1)) === shape.width - 1)
            return { shape, source: shift.vec };
    }
    if (info.id === b.BinaryId) {
        const { op, left, right } = info;
        const shape = lanes.find(lane => lane.lt === op || lane.gt === op);
        if (!shape)
            return;
        const [source, zero] = op === shape.lt ? [left, right] : [right, left];
        if (isSplat(m, zero, shape.width, 0))
            return { shape, source };
    }
    return undefined;
}
function readsPair(expr, op, a, c) {
    const pair = b.getExpressionInfo(expr);
    return pair.id === b.BinaryId && pair.op === op &&
        ((reads(pair.left, a) && reads(pair.right, c)) || (reads(pair.left, c) && reads(pair.right, a)));
}
function capturedInput(source, sign) {
    const input = b.getExpressionInfo(source);
    return (input.id === b.LocalGetId || (input.id === b.LocalSetId && input.isTee)) && input.index !== sign
        ? input.index : undefined;
}
function absolute(m, width, input) {
    const lane = width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
    return lane.abs(m.local.get(input, b.v128));
}
export function fuseInlineLaneMagnitude(m, expr) {
    if (b.getExpressionType(expr) !== b.v128)
        return expr;
    const outer = b.getExpressionInfo(expr);
    const width = lanes.find(lane => lane.add === outer.op)?.width;
    if (width === undefined || b.getExpressionId(outer.left) !== b.BinaryId)
        return expr;
    const mask = b.getExpressionInfo(outer.left);
    if (mask.op !== b.AndVec128)
        return expr;
    let tee = mask.left;
    let one = mask.right;
    if (b.getExpressionId(mask.right) === b.LocalSetId) {
        tee = mask.right;
        one = mask.left;
    }
    if (b.getExpressionId(tee) !== b.LocalSetId || !isSplat(m, one, width, 1))
        return expr;
    const { index, value, isTee } = b.getExpressionInfo(tee);
    if (!isTee)
        return expr;
    const sign = signMask(m, value);
    if (!sign || sign.shape.width !== width)
        return expr;
    const input = capturedInput(sign.source, index);
    if (input === undefined || !readsPair(outer.right, b.XorVec128, input, index))
        return expr;
    return m.block(null, [m.drop(tee), absolute(m, width, input)], b.v128);
}
function magnitude(m, { width, add, sub }, expr, input, sign) {
    const outer = b.getExpressionInfo(expr);
    if (outer.id !== b.BinaryId)
        return false;
    if (outer.op === sub)
        return reads(outer.right, sign) && readsPair(outer.left, b.XorVec128, input, sign);
    if (outer.op === b.XorVec128)
        return (reads(outer.right, sign) && readsPair(outer.left, add, input, sign)) ||
            (reads(outer.left, sign) && readsPair(outer.right, add, input, sign));
    if (outer.op !== add)
        return false;
    const correction = (expr) => {
        const mask = b.getExpressionInfo(expr);
        return mask.id === b.BinaryId && mask.op === b.AndVec128 &&
            ((reads(mask.left, sign) && isSplat(m, mask.right, width, 1)) ||
                (reads(mask.right, sign) && isSplat(m, mask.left, width, 1)));
    };
    return (readsPair(outer.left, b.XorVec128, input, sign) && correction(outer.right)) ||
        (readsPair(outer.right, b.XorVec128, input, sign) && correction(outer.left));
}
export function fuseLaneMagnitude(m, expr) {
    const { children } = b.getExpressionInfo(expr);
    let changed = false;
    for (let i = 1; i < children.length; ++i) {
        const save = b.getExpressionInfo(children[i - 1]);
        if (save.id !== b.LocalSetId || save.isTee)
            continue;
        const sign = signMask(m, save.value);
        if (!sign)
            continue;
        const { shape, source } = sign;
        const input = capturedInput(source, save.index);
        if (input === undefined)
            continue;
        const next = b.getExpressionInfo(children[i]);
        let value = children[i];
        if (next.id === b.StoreId) {
            const store = next;
            if (![b.LocalGetId, b.ConstId, b.GlobalGetId].includes(b.getExpressionId(store.ptr)))
                continue;
            value = store.value;
        }
        else if (next.id === b.LocalSetId)
            value = next.value;
        if (!magnitude(m, shape, value, input, save.index))
            continue;
        const result = absolute(m, shape.width, input);
        if (next.id === b.StoreId)
            raw._BinaryenStoreSetValue(children[i], result);
        else if (next.id === b.LocalSetId)
            raw._BinaryenLocalSetSetValue(children[i], result);
        else
            raw._BinaryenBlockSetChildAt(expr, i, result);
        changed = true;
    }
    return changed;
}
