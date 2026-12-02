import b from "assemblyscript/binaryen";
function local(expr) {
    const info = b.getExpressionInfo(expr);
    if (info.id === b.LocalGetId || (info.id === b.LocalSetId && info.isTee))
        return info.index;
    return -1;
}
function readsOnly(expr) {
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
        case b.LocalGetId:
        case b.ConstId:
            return true;
        case b.LoadId:
        case b.SIMDLoadId:
            return readsOnly(n.ptr);
        case b.UnaryId:
            return readsOnly(n.value);
        case b.BinaryId: {
            const { left, right } = n;
            return readsOnly(left) && readsOnly(right);
        }
        default:
            return false;
    }
}
export function fuseRoundedAverage(m, expr) {
    const sub = b.getExpressionInfo(expr);
    const bytes = sub.op === b.SubVecI8x16;
    if (!bytes && sub.op !== b.SubVecI16x8)
        return expr;
    const union = b.getExpressionInfo(sub.left);
    const shift = b.getExpressionInfo(sub.right);
    if (union.id !== b.BinaryId ||
        union.op !== b.OrVec128 ||
        shift.id !== b.SIMDShiftId ||
        shift.op !== (bytes ? b.ShrUVecI8x16 : b.ShrUVecI16x8))
        return expr;
    const count = b.getExpressionInfo(shift.shift);
    const diff = b.getExpressionInfo(shift.vec);
    if (count.id !== b.ConstId ||
        count.value !== 1 ||
        diff.id !== b.BinaryId ||
        diff.op !== b.XorVec128 ||
        b.getExpressionId(diff.left) !== b.LocalGetId ||
        b.getExpressionId(diff.right) !== b.LocalGetId)
        return expr;
    const a = local(union.left), c = local(union.right);
    const x = local(diff.left), y = local(diff.right);
    if (a < 0 ||
        c < 0 ||
        a === c ||
        !((a === x && c === y) || (a === y && c === x)))
        return expr;
    const second = b.getExpressionInfo(union.right);
    if (second.id === b.LocalSetId && !readsOnly(second.value))
        return expr;
    return (bytes ? m.i8x16 : m.i16x8).avgr_u(union.left, union.right);
}
