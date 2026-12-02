import b from "assemblyscript/binaryen";
const raw = b;
const shifts = new Map([
    [b.ShrSVecI8x16, [8, b.SubVecI8x16, b.AddVecI8x16]],
    [b.ShrSVecI16x8, [16, b.SubVecI16x8, b.AddVecI16x8]],
    [b.ShrSVecI32x4, [32, b.SubVecI32x4, b.AddVecI32x4]],
    [b.ShrSVecI64x2, [64, b.SubVecI64x2, b.AddVecI64x2]],
]);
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
export function fuseLaneMagnitude(m, expr) {
    const { children } = b.getExpressionInfo(expr);
    let changed = false;
    for (let i = 1; i < children.length; ++i) {
        const save = b.getExpressionInfo(children[i - 1]);
        if (save.id !== b.LocalSetId || save.isTee)
            continue;
        const shift = b.getExpressionInfo(save.value);
        if (shift.id !== b.SIMDShiftId)
            continue;
        const ops = shifts.get(shift.op);
        if (!ops)
            continue;
        const [width, sub, add] = ops;
        const count = shiftCount(shift.shift);
        if (count === undefined || (count & (width - 1)) !== width - 1)
            continue;
        const input = b.getExpressionInfo(shift.vec);
        if (!(input.id === b.LocalGetId ||
            (input.id === b.LocalSetId && input.isTee)) ||
            input.index === save.index)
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
        const outer = b.getExpressionInfo(value);
        if (outer.id !== b.BinaryId)
            continue;
        const xorLast = outer.op === b.XorVec128;
        if (!xorLast && outer.op !== sub)
            continue;
        let inner = outer.left;
        if (!reads(outer.right, save.index)) {
            if (!xorLast || !reads(outer.left, save.index))
                continue;
            inner = outer.right;
        }
        const pair = b.getExpressionInfo(inner);
        if (pair.id !== b.BinaryId || pair.op !== (xorLast ? add : b.XorVec128))
            continue;
        if (!(reads(pair.left, input.index) && reads(pair.right, save.index)) &&
            !(reads(pair.right, input.index) && reads(pair.left, save.index)))
            continue;
        const lane = width === 8
            ? m.i8x16
            : width === 16
                ? m.i16x8
                : width === 32
                    ? m.i32x4
                    : m.i64x2;
        const result = lane.abs(m.local.get(input.index, b.v128));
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
