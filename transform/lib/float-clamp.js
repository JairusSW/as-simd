import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const lane = new DataView(new ArrayBuffer(4));
function floatSplatBits(m, expr) {
    const bits = integerSplat(m, expr, 32);
    if (bits !== undefined)
        return bits;
    const splat = b.getExpressionInfo(expr);
    if (splat.id !== b.UnaryId || splat.op !== b.SplatVecF32x4)
        return;
    const value = b.getExpressionInfo(splat.value);
    if (value.id !== b.ConstId || value.type !== b.f32)
        return;
    lane.setFloat32(0, value.value, true);
    return lane.getUint32(0, true);
}
function withBound(m, value, valid) {
    const right = floatSplatBits(m, value.right);
    if (right !== undefined && valid(right))
        return { input: value.left, bound: value.right };
    const left = floatSplatBits(m, value.left);
    return left !== undefined && valid(left) ? { input: value.right, bound: value.left } : undefined;
}
function removeBound(m, expr, op, bits) {
    const node = b.getExpressionInfo(expr);
    return node.id === b.BinaryId && node.op === op
        ? withBound(m, node, value => value === bits)?.input : undefined;
}
const rounding = new Map([
    [b.NearestVecF32x4, "nearest"], [b.FloorVecF32x4, "floor"],
    [b.CeilVecF32x4, "ceil"], [b.TruncVecF32x4, "trunc"],
]);
function clampedConversion(m, expr, upperBits) {
    const conversion = b.getExpressionInfo(expr);
    if (conversion.id !== b.UnaryId ||
        conversion.op !== b.TruncSatSVecF32x4ToVecI32x4 && conversion.op !== b.TruncSatUVecF32x4ToVecI32x4)
        return expr;
    const round = b.getExpressionInfo(conversion.value);
    const op = round.id === b.UnaryId ? rounding.get(round.op) : undefined;
    const input = op === undefined ? conversion.value : round.value;
    const belowMax = removeBound(m, input, b.MaxVecF32x4, 0) ?? input;
    const upper = removeBound(m, belowMax, b.MinVecF32x4, upperBits);
    if (upper === undefined)
        return expr;
    const value = removeBound(m, upper, b.MaxVecF32x4, 0) ?? upper;
    const rounded = op === undefined || op === "trunc" ? value : m.f32x4[op](value);
    return m.i32x4.trunc_sat_f32x4_s(rounded);
}
function packByteHalf(m, expr) {
    const narrow = b.getExpressionInfo(expr);
    if (narrow.id !== b.BinaryId ||
        narrow.op !== b.NarrowSVecI32x4ToVecI16x8 && narrow.op !== b.NarrowUVecI32x4ToVecI16x8)
        return expr;
    const left = clampedConversion(m, narrow.left, 0x437f0000);
    const right = clampedConversion(m, narrow.right, 0x437f0000);
    if (narrow.op === b.NarrowUVecI32x4ToVecI16x8 && (left === narrow.left || right === narrow.right) ||
        left === narrow.left && right === narrow.right)
        return expr;
    return m.i16x8.narrow_i32x4_s(left, right);
}
export function fuseFloatNarrow(m, expr) {
    const narrow = b.getExpressionInfo(expr);
    if (narrow.op === b.NarrowUVecI16x8ToVecI8x16) {
        const left = packByteHalf(m, narrow.left);
        const right = packByteHalf(m, narrow.right);
        return left === narrow.left && right === narrow.right ? expr : m.i8x16.narrow_i16x8_u(left, right);
    }
    if (narrow.op === b.NarrowUVecI32x4ToVecI16x8) {
        const left = clampedConversion(m, narrow.left, 0x477fff00);
        const right = clampedConversion(m, narrow.right, 0x477fff00);
        return left === narrow.left && right === narrow.right ? expr : m.i16x8.narrow_i32x4_u(left, right);
    }
    return expr;
}
export function lowerFloatClamp(m, expr) {
    const min = b.getExpressionInfo(expr);
    if (min.id !== b.BinaryId || min.op !== b.MinVecF32x4)
        return expr;
    const upper = withBound(m, min, bits => bits > 0 && bits <= 0x7f800000);
    if (!upper)
        return expr;
    const max = b.getExpressionInfo(upper.input);
    if (max.id !== b.BinaryId || max.op !== b.MaxVecF32x4)
        return expr;
    const lower = withBound(m, max, bits => bits === 0);
    if (!lower)
        return expr;
    const result = m.f32x4.pmin(m.f32x4.pmax(lower.input, lower.bound), upper.bound);
    const input = b.getExpressionInfo(lower.input);
    if (input.id === b.BinaryId && input.op === b.AddVecF32x4 &&
        withBound(m, input, bits => (bits & 0x7fffffff) > 0 && (bits & 0x7fffffff) < 0x7f800000)) {
        return result;
    }
    return m.f32x4.add(result, m.v128.const(new Array(16).fill(0)));
}
