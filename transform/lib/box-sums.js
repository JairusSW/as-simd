import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";
const lanes = new Map([
    [b.AddVecI8x16, { bytes: 1, logical: b.ShrUVecI8x16, arithmetic: b.ShrSVecI8x16 }],
    [b.AddVecI16x8, { bytes: 2, logical: b.ShrUVecI16x8, arithmetic: b.ShrSVecI16x8 }],
    [b.AddVecI32x4, { bytes: 4, logical: b.ShrUVecI32x4, arithmetic: b.ShrSVecI32x4 }],
]);
export function boxSumWidth() {
    const width = process.env["AS_SIMD_NATIVE_BOX_SUM"];
    if (width !== undefined)
        return /^[124](?:-index)?$/.test(width) ? width : undefined;
    if (process.env["AS_SIMD_NATIVE_WINDOWS"] !== undefined)
        return;
    const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
    if (engine !== "v8" && engine !== "jsc" && engine !== "wago")
        return;
    if (target === "arm64")
        return "4-index";
    if (target === "x64")
        return engine === "jsc" ? "2" : "4";
    return;
}
export function isBoxSumAddition(op) {
    return lanes.has(op);
}
export function boxSumRow(load) {
    if (load.isAtomic || load.type !== b.v128 || load.bytes !== 16)
        return;
    const add = binary(load.ptr);
    const base = add?.op === b.AddInt32 ? add.left : load.ptr;
    return b.getExpressionId(base) === b.LocalGetId ? b.getExpressionInfo(base).index : undefined;
}
function binary(expr) {
    return b.getExpressionId(expr) === b.BinaryId ? b.getExpressionInfo(expr) : undefined;
}
export function boxSumResult(m, expr) {
    const shift = b.getExpressionId(expr) === b.SIMDShiftId ? b.getExpressionInfo(expr) : undefined;
    const root = shift?.vec ?? expr;
    const add = binary(root);
    const lane = add && lanes.get(add.op);
    if (!add || !lane || (shift && (b.getExpressionId(shift.shift) !== b.ConstId ||
        (shift.op !== lane.logical && shift.op !== lane.arithmetic))))
        return;
    const bits = lane.bytes === 1 ? 8 : lane.bytes === 2 ? 16 : 32;
    const ops = lane.bytes === 1 ? m.i8x16 : lane.bytes === 2 ? m.i16x8 : m.i32x4;
    return {
        input: root, bytes: lane.bytes, bits,
        finish(value, bias) {
            const normalized = bias ? ops.add(value, ops.splat(m.i32.const(bias))) : value;
            if (!shift)
                return normalized;
            const amount = m.copyExpression(shift.shift);
            return shift.op === lane.logical ? ops.shr_u(normalized, amount) : ops.shr_s(normalized, amount);
        },
    };
}
export function scheduleBoxSum(m, width, taps, tapStride, slot, column, add, store) {
    const split = (length) => 2 ** Math.floor(Math.log2(length - 1));
    const sizes = new Map([[taps, width]]);
    for (let length = taps; length > 1; --length) {
        const vectors = sizes.get(length);
        if (!vectors)
            continue;
        const left = split(length), right = length - left;
        const halo = Math.ceil(left * tapStride / 16);
        sizes.set(left, Math.max(sizes.get(left) ?? 0, vectors));
        sizes.set(right, Math.max(sizes.get(right) ?? 0, vectors + halo));
    }
    sizes.delete(taps);
    const stages = [...sizes].sort(([a], [b]) => a - b)
        .map(([length, vectors]) => ({ length, locals: Array.from({ length: vectors }, slot) }));
    const locals = new Map(stages.map(({ length, locals }) => [length, locals]));
    const get = (length, vector) => m.local.get(locals.get(length)[vector], b.v128);
    function sum(length, vector) {
        if (length === 1)
            return column(vector * 16);
        const left = split(length), right = length - left, distance = left * tapStride;
        const first = vector + (distance >> 4), shift = distance & 15;
        const start = get(right, first);
        const tail = shift ? m.i8x16.shuffle(start, get(right, first + 1), Array.from({ length: 16 }, (_, i) => i + shift)) : start;
        return add(get(left, vector), tail);
    }
    const seed = [], steps = [];
    for (const { length, locals } of stages) {
        const carry = locals.length - width;
        for (const [vector, dst] of locals.entries()) {
            (vector < carry ? seed : steps).push(m.local.set(dst, sum(length, vector)));
        }
    }
    for (let vector = 0; vector < width; ++vector)
        steps.push(store(vector * 16, sum(taps, vector)));
    for (const { length, locals } of stages) {
        for (let i = 0; i < locals.length - width; ++i)
            steps.push(m.local.set(locals[i], get(length, width + i)));
    }
    return { seed, steps, needed: sizes.get(1) };
}
