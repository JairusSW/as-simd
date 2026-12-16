import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const exactLimit = 2 ** 24;
const signedHalf = [-32768, 32767];
const unsignedHalf = [0, 65535];
const extendRanges = new Map([
    [b.ExtendLowSVecI16x8ToVecI32x4, signedHalf],
    [b.ExtendHighSVecI16x8ToVecI32x4, signedHalf],
    [b.ExtendLowUVecI16x8ToVecI32x4, unsignedHalf],
    [b.ExtendHighUVecI16x8ToVecI32x4, unsignedHalf],
]);
const operations = new Map([
    [b.AddVecF32x4, "add"], [b.SubVecF32x4, "sub"], [b.MulVecF32x4, "mul"],
    [b.MinVecF32x4, "min_s"], [b.MaxVecF32x4, "max_s"],
    [b.PMinVecF32x4, "min_s"], [b.PMaxVecF32x4, "max_s"],
]);
const rounds = new Set([b.NearestVecF32x4, b.FloorVecF32x4, b.CeilVecF32x4, b.TruncVecF32x4]);
const bits = new DataView(new ArrayBuffer(4));
function sourceRange(m, value, signed, depth = 4) {
    if (!depth)
        return;
    const n = b.getExpressionInfo(value);
    if (n.id === b.LocalSetId) {
        const tee = n;
        return tee.isTee ? sourceRange(m, tee.value, signed, depth - 1) : undefined;
    }
    if (n.id === b.UnaryId) {
        const range = extendRanges.get(n.op);
        return range && (signed || range[0] >= 0) ? range : undefined;
    }
    if (n.id === b.SIMDLoadId) {
        const { op } = n;
        if (op === b.Load16x4SVec128 && signed)
            return signedHalf;
        if (op === b.Load16x4UVec128)
            return unsignedHalf;
    }
    if (n.id === b.SIMDShiftId) {
        const { op, shift } = n;
        const distance = b.getExpressionInfo(shift);
        if (distance.id !== b.ConstId || typeof distance.value !== "number")
            return;
        const amount = distance.value & 31;
        if (op === b.ShrSVecI32x4 && signed && amount >= 7) {
            const half = 2 ** (31 - amount);
            return [-half, half - 1];
        }
        if (op === b.ShrUVecI32x4 && amount >= 8)
            return [0, 2 ** (32 - amount) - 1];
    }
    if (n.id === b.BinaryId) {
        const { op, left, right } = n;
        if (op === b.AndVec128) {
            const mask = integerSplat(m, right, 32) ?? integerSplat(m, left, 32);
            if (mask !== undefined && mask <= exactLimit)
                return [0, mask];
        }
    }
    return undefined;
}
function resultRange(op, [a, c], [x, y]) {
    switch (op) {
        case "add": return [a + x, c + y];
        case "sub": return [a - y, c - x];
        case "mul": {
            const endpoints = [a * x, a * y, c * x, c * y];
            return [Math.min(...endpoints), Math.max(...endpoints)];
        }
        case "min_s": return [Math.min(a, x), Math.min(c, y)];
        case "max_s": return [Math.max(a, x), Math.max(c, y)];
    }
}
function exactInteger(m, src, budget) {
    if (--budget.remaining < 0)
        return;
    const node = b.getExpressionInfo(src);
    if (node.id === b.UnaryId) {
        const { op, value } = node;
        if (rounds.has(op))
            return exactInteger(m, value, budget);
        if (op === b.ConvertSVecI32x4ToVecF32x4 || op === b.ConvertUVecI32x4ToVecF32x4) {
            const range = sourceRange(m, value, op === b.ConvertSVecI32x4ToVecF32x4);
            return range && { value, range };
        }
    }
    if (node.id === b.BinaryId) {
        const { op, left, right } = node;
        const integerOp = operations.get(op);
        if (!integerOp)
            return;
        const a = exactInteger(m, left, budget);
        const c = a && exactInteger(m, right, budget);
        if (!a || !c)
            return;
        const range = resultRange(integerOp, a.range, c.range);
        if (range[0] < -exactLimit || range[1] > exactLimit)
            return;
        return { value: m.i32x4[integerOp](a.value, c.value), range };
    }
    let constant;
    if (node.id === b.UnaryId && node.op === b.SplatVecF32x4) {
        const lane = b.getExpressionInfo(node.value);
        if (lane.id !== b.ConstId || lane.type !== b.f32)
            return;
        constant = lane.value;
    }
    else {
        const splat = integerSplat(m, src, 32);
        if (splat === undefined)
            return;
        bits.setUint32(0, splat, true);
        constant = bits.getFloat32(0, true);
    }
    if (!Number.isInteger(constant) || Math.abs(constant) > exactLimit)
        return;
    return { value: m.i32x4.splat(m.i32.const(constant | 0)), range: [constant, constant] };
}
export function lowerExactFloatInteger(m, expr) {
    const { op, value } = b.getExpressionInfo(expr);
    if (op !== b.TruncSatSVecF32x4ToVecI32x4 && op !== b.TruncSatUVecF32x4ToVecI32x4)
        return expr;
    const integer = exactInteger(m, value, { remaining: 24 });
    if (!integer)
        return expr;
    return op === b.TruncSatSVecF32x4ToVecI32x4 || integer.range[0] >= 0 ? integer.value :
        m.i32x4.max_s(integer.value, m.i32x4.splat(m.i32.const(0)));
}
