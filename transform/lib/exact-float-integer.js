import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const exactLimit = 2 ** 24;
const maxFraction = 30;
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
const raw = b;
export function constantF32Splat(m, expr) {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.UnaryId && node.op === b.SplatVecF32x4) {
        const lane = b.getExpressionInfo(node.value);
        return lane.id === b.ConstId && lane.type === b.f32 ? lane.value : undefined;
    }
    const splat = integerSplat(m, expr, 32);
    if (splat === undefined)
        return;
    bits.setUint32(0, splat, true);
    return bits.getFloat32(0, true);
}
export function exactVectorIntegerRange(m, value, signed, depth = 4) {
    if (!depth)
        return;
    const n = b.getExpressionInfo(value);
    if (n.id === b.LocalSetId) {
        const tee = n;
        return tee.isTee ? exactVectorIntegerRange(m, tee.value, signed, depth - 1) : undefined;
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
const inExactRange = (range) => range[0] >= -exactLimit && range[1] <= exactLimit;
function alignFraction(m, value, fraction) {
    const shift = fraction - value.fraction;
    if (!shift)
        return value;
    const factor = 2 ** shift;
    const range = [value.range[0] * factor, value.range[1] * factor];
    if (!inExactRange(range))
        return;
    return { value: m.i32x4.shl(value.value, m.i32.const(shift)), range, fraction };
}
function exactInteger(m, src, budget) {
    if (--budget.remaining < 0)
        return;
    const node = b.getExpressionInfo(src);
    if (node.id === b.UnaryId) {
        const { op, value } = node;
        if (rounds.has(op)) {
            const input = exactInteger(m, value, budget);
            return input?.fraction === 0 ? input : undefined;
        }
        if (op === b.ConvertSVecI32x4ToVecF32x4 || op === b.ConvertUVecI32x4ToVecF32x4) {
            const range = exactVectorIntegerRange(m, value, op === b.ConvertSVecI32x4ToVecF32x4);
            return range && { value, range, fraction: 0 };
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
        const multiply = integerOp === "mul";
        const fraction = multiply ? a.fraction + c.fraction : Math.max(a.fraction, c.fraction);
        if (fraction > budget.maxFraction)
            return;
        const lhs = multiply ? a : alignFraction(m, a, fraction);
        const rhs = multiply ? c : alignFraction(m, c, fraction);
        if (!lhs || !rhs)
            return;
        const range = resultRange(integerOp, lhs.range, rhs.range);
        if (!inExactRange(range))
            return;
        return { value: m.i32x4[integerOp](lhs.value, rhs.value), range, fraction };
    }
    let constant = constantF32Splat(m, src);
    if (constant === undefined || !Number.isFinite(constant))
        return;
    let fraction = 0;
    while (fraction < budget.maxFraction && !Number.isInteger(constant)) {
        constant *= 2;
        fraction++;
    }
    if (!Number.isInteger(constant) || Math.abs(constant) > exactLimit)
        return;
    return { value: m.i32x4.splat(m.i32.const(constant | 0)), range: [constant, constant], fraction };
}
function roundFraction(m, func, integer, rounding, unsigned) {
    const { value, range, fraction } = integer;
    if (!fraction)
        return value;
    const lanes = m.i32x4;
    const splat = (n) => lanes.splat(m.i32.const(n));
    const floor = (n) => lanes.shr_s(n, m.i32.const(fraction));
    const mask = (1 << fraction) - 1;
    if (rounding === b.FloorVecF32x4)
        return floor(value);
    if (rounding === b.CeilVecF32x4)
        return floor(lanes.add(value, splat(mask)));
    if (rounding === b.NearestVecF32x4) {
        if (!func)
            return 0;
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        const save = m.local.tee(slot, value, b.v128);
        const parity = m.v128.and(floor(m.local.get(slot, b.v128)), splat(1));
        return floor(lanes.add(save, lanes.add(splat(mask >>> 1), parity)));
    }
    if (unsigned || range[0] >= 0)
        return floor(value);
    if (range[1] <= 0)
        return floor(lanes.add(value, splat(mask)));
    if (!func)
        return 0;
    const slot = raw._BinaryenFunctionAddVar(func, b.v128);
    const save = m.local.tee(slot, value, b.v128);
    const sign = lanes.shr_s(m.local.get(slot, b.v128), m.i32.const(31));
    return floor(lanes.add(save, m.v128.and(sign, splat(mask))));
}
export function lowerExactFloatInteger(m, expr, func = 0, fractional = false) {
    const { op, value } = b.getExpressionInfo(expr);
    if (op !== b.TruncSatSVecF32x4ToVecI32x4 && op !== b.TruncSatUVecF32x4ToVecI32x4)
        return expr;
    const round = b.getExpressionInfo(value);
    const rounding = round.id === b.UnaryId && rounds.has(round.op) ? round.op : 0;
    const unsigned = op === b.TruncSatUVecF32x4ToVecI32x4;
    const allowFraction = fractional === true || (fractional === "unsigned-ceil" && unsigned && rounding === b.CeilVecF32x4);
    const integer = exactInteger(m, rounding ? round.value : value, { remaining: 24, maxFraction: allowFraction ? maxFraction : 0 });
    if (!integer)
        return expr;
    const integral = roundFraction(m, func, integer, rounding, unsigned);
    if (!integral)
        return expr;
    return !unsigned || integer.range[0] >= 0 ? integral :
        m.i32x4.max_s(integral, m.i32x4.splat(m.i32.const(0)));
}
