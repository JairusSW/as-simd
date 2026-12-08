import b from "assemblyscript/binaryen";
const comparisons = new Map([
    [b.EqInt32, b.EqVecI32x4],
    [b.NeInt32, b.NeVecI32x4],
    [b.LtSInt32, b.LtSVecI32x4],
    [b.LeSInt32, b.LeSVecI32x4],
    [b.GtSInt32, b.GtSVecI32x4],
    [b.GeSInt32, b.GeSVecI32x4],
    [b.LtUInt32, b.LtUVecI32x4],
    [b.LeUInt32, b.LeUVecI32x4],
    [b.GtUInt32, b.GtUVecI32x4],
    [b.GeUInt32, b.GeUVecI32x4],
]);
const raw = b;
function binary(expr) {
    if (b.getExpressionId(expr) === b.BinaryId)
        return b.getExpressionInfo(expr);
    return undefined;
}
function int32(expr) {
    if (b.getExpressionId(expr) === b.ConstId) {
        const constant = b.getExpressionInfo(expr);
        if (constant.type === b.i32)
            return constant.value;
    }
    return undefined;
}
export function fuseExtractMask(m, expr) {
    if (binary(expr)?.op !== b.OrInt32)
        return expr;
    const leaves = [];
    function gather(expr) {
        const pair = binary(expr);
        if (pair?.op === b.OrInt32)
            return leaves.length < 4 && gather(pair.left) && gather(pair.right);
        leaves.push(expr);
        return leaves.length <= 4;
    }
    if (!gather(expr) || leaves.length < 3)
        return expr;
    let vec = -1;
    let relation = -1;
    let cutoff = 0;
    let lanes = 0;
    const writes = [];
    for (let leaf of leaves) {
        let bit = 0;
        const shift = binary(leaf);
        if (shift?.op === b.ShlInt32) {
            const offset = int32(shift.right);
            if (offset === undefined || offset < 0 || offset > 3)
                return expr;
            bit = offset;
            leaf = shift.left;
        }
        const compare = binary(leaf);
        if (!compare || (lanes & (1 << bit)))
            return expr;
        const op = comparisons.get(compare.op);
        const value = int32(compare.right);
        if (op === undefined || value === undefined)
            return expr;
        let extracted = compare.left;
        if (b.getExpressionId(extracted) === b.LocalSetId) {
            const write = b.getExpressionInfo(extracted);
            if (!write.isTee || write.type !== b.i32)
                return expr;
            extracted = write.value;
            writes.push(write);
        }
        if (b.getExpressionId(extracted) !== b.SIMDExtractId)
            return expr;
        const lane = b.getExpressionInfo(extracted);
        if (lane.op !== b.ExtractLaneVecI32x4 || lane.index !== bit ||
            b.getExpressionId(lane.vec) !== b.LocalGetId)
            return expr;
        const source = b.getExpressionInfo(lane.vec).index;
        if (vec >= 0 && (source !== vec || relation !== op || cutoff !== value))
            return expr;
        vec = source;
        relation = op;
        cutoff = value;
        lanes |= 1 << bit;
    }
    const compare = raw._BinaryenBinary(m.ptr, relation, m.local.get(vec, b.v128), m.i32x4.splat(m.i32.const(cutoff)));
    const bits = m.i32x4.bitmask(compare);
    const result = lanes === 15 ? bits : m.i32.and(bits, m.i32.const(lanes));
    return writes.length ? m.block(null, [
        ...writes.map(write => m.local.set(write.index, write.value)),
        result,
    ], b.i32) : result;
}
