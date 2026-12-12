import b from "assemblyscript/binaryen";
const extensions = new Map([
    [b.ExtendLowSVecI8x16ToVecI16x8, { bytes: 1, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI16x8 }],
    [b.ExtendHighSVecI8x16ToVecI16x8, { bytes: 1, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI16x8 }],
    [b.ExtendLowUVecI8x16ToVecI16x8, { bytes: 1, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI16x8 }],
    [b.ExtendHighUVecI8x16ToVecI16x8, { bytes: 1, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI16x8 }],
    [b.ExtendLowSVecI16x8ToVecI32x4, { bytes: 2, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI32x4 }],
    [b.ExtendHighSVecI16x8ToVecI32x4, { bytes: 2, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI32x4 }],
    [b.ExtendLowUVecI16x8ToVecI32x4, { bytes: 2, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI32x4 }],
    [b.ExtendHighUVecI16x8ToVecI32x4, { bytes: 2, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI32x4 }],
    [b.ExtendLowSVecI32x4ToVecI64x2, { bytes: 4, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI64x2 }],
    [b.ExtendHighSVecI32x4ToVecI64x2, { bytes: 4, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI64x2 }],
    [b.ExtendLowUVecI32x4ToVecI64x2, { bytes: 4, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI64x2 }],
    [b.ExtendHighUVecI32x4ToVecI64x2, { bytes: 4, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI64x2 }],
]);
const multiplyWidths = new Map([[b.MulVecI16x8, 1], [b.MulVecI32x4, 2], [b.MulVecI64x2, 4]]);
const addWidths = new Map([[b.AddVecI16x8, 1], [b.AddVecI32x4, 2]]);
const raw = b;
function adjacentLanes(expr, bytes, high, allowTee) {
    if (b.getExpressionId(expr) !== b.SIMDShuffleId)
        return;
    const { left, right, mask } = b.getExpressionInfo(expr);
    const offset = high ? 8 : 0;
    const start = mask[offset];
    const parity = (start & 15) / bytes;
    if (parity !== 0 && parity !== 1)
        return;
    for (let i = 0; i < 8; i++) {
        if (mask[offset + i] !== start + i + Math.floor(i / bytes) * bytes)
            return;
    }
    const [input, discarded] = start < 16 ? [left, right] : [right, left];
    const other = b.getExpressionId(discarded);
    if (other !== b.LocalGetId && other !== b.ConstId)
        return;
    const source = b.getExpressionInfo(input);
    if (source.id === b.LocalGetId)
        return { input, index: source.index, parity };
    if (allowTee && source.id === b.LocalSetId && source.isTee)
        return { input, index: source.index, parity };
    return undefined;
}
export function fuseWidenedArithmetic(m, expr) {
    const { op, left, right } = b.getExpressionInfo(expr);
    const product = multiplyWidths.get(op), sum = addWidths.get(op);
    if (!product && !sum)
        return expr;
    const a = b.getExpressionInfo(left);
    const c = b.getExpressionInfo(right);
    if (a.id !== b.UnaryId || c.id !== b.UnaryId)
        return expr;
    const aw = extensions.get(a.op), cw = extensions.get(c.op);
    if (!aw || !cw || aw.bytes !== (product ?? sum) || cw.bytes !== aw.bytes || aw.signed !== cw.signed)
        return expr;
    const { bytes, signed, high } = aw;
    if (product) {
        if (a.op !== c.op)
            return expr;
        return raw._BinaryenBinary(m.ptr, aw.wideningMultiply, a.value, c.value);
    }
    const first = adjacentLanes(a.value, bytes, high, true), second = adjacentLanes(c.value, bytes, cw.high, false);
    if (!first || !second || first.index !== second.index || first.parity === second.parity)
        return expr;
    const input = first.input;
    return bytes === 1
        ? signed ? m.i16x8.extadd_pairwise_i8x16_s(input) : m.i16x8.extadd_pairwise_i8x16_u(input)
        : signed ? m.i32x4.extadd_pairwise_i16x8_s(input) : m.i32x4.extadd_pairwise_i16x8_u(input);
}
