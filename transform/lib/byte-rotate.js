import { simdTarget } from "./target.js";
import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
const shifts = new Map([
    [b.ShlVecI16x8, 16],
    [b.ShrUVecI16x8, -16],
    [b.ShlVecI32x4, 32],
    [b.ShrUVecI32x4, -32],
    [b.ShlVecI64x2, 64],
    [b.ShrUVecI64x2, -64],
]);
function byteRotation(expr) {
    if (b.getExpressionId(expr) !== b.BinaryId)
        return;
    const join = b.getExpressionInfo(expr);
    if (join.op !== b.OrVec128 && join.op !== b.XorVec128)
        return;
    if (b.getExpressionId(join.left) !== b.SIMDShiftId ||
        b.getExpressionId(join.right) !== b.SIMDShiftId)
        return;
    const a = b.getExpressionInfo(join.left);
    const c = b.getExpressionInfo(join.right);
    const direction = shifts.get(a.op);
    if (!direction || shifts.get(c.op) !== -direction)
        return;
    const width = Math.abs(direction);
    const first = integerConstantValue(a.shift, 32), second = integerConstantValue(c.shift, 32);
    if (first === null || second === null)
        return;
    const left = Number((direction > 0 ? first : second) & BigInt(width - 1));
    const right = Number((direction > 0 ? second : first) & BigInt(width - 1));
    if (left + right !== width || left % 8)
        return;
    const firstId = b.getExpressionId(a.vec);
    if ((firstId !== b.LocalGetId && firstId !== b.LocalSetId) ||
        b.getExpressionId(c.vec) !== b.LocalGetId)
        return;
    const value = b.getExpressionInfo(a.vec);
    const reuse = b.getExpressionInfo(c.vec);
    if ((value.id === b.LocalSetId && !value.isTee) ||
        value.index !== reuse.index)
        return;
    const laneBytes = width / 8;
    const indices = Array.from({ length: 16 }, (_, i) => (i & -laneBytes) + ((i - left / 8) & (laneBytes - 1)));
    return { input: a.vec, reuse: c.vec, indices, width };
}
export function rotateBytes(m, expr) {
    const r = byteRotation(expr);
    return r
        ? m.i8x16.shuffle(m.copyExpression(r.input), m.copyExpression(r.reuse), r.indices)
        : expr;
}
export function composeByteRotations(m, func, expr, swapHalfwords) {
    const outer = byteRotation(expr);
    if (!outer)
        return 0;
    const stages = [outer];
    let base = outer.input;
    for (;;) {
        const tee = b.getExpressionInfo(base);
        if (tee.id !== b.LocalSetId || !tee.isTee)
            break;
        const inner = byteRotation(tee.value);
        if (!inner)
            break;
        stages.push(inner);
        base = inner.input;
    }
    if (stages.length === 1)
        return swapHalfwords && outer.width === 16
            ? m.i8x16.shuffle(m.copyExpression(base), m.copyExpression(outer.reuse), outer.indices)
            : 0;
    const raw = b;
    const saved = raw._BinaryenFunctionAddVar(func, b.v128);
    const read = () => m.local.get(saved, b.v128);
    const steps = [m.local.set(saved, m.copyExpression(base))];
    let map = Array.from({ length: 16 }, (_, i) => i);
    for (let i = stages.length - 1; i >= 0; i--) {
        map = stages[i].indices.map((index) => map[index]);
        const value = m.i8x16.shuffle(read(), read(), map);
        if (i === 0)
            steps.push(value);
        else {
            const tee = b.getExpressionInfo(stages[i - 1].input);
            steps.push(m.local.set(tee.index, value));
        }
    }
    return m.block(null, steps, b.v128);
}
export function preferReverseSwizzle() {
    const override = process.env["AS_SIMD_REVERSE_SWIZZLE"];
    if (override !== undefined)
        return override === "1";
    return simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "v8";
}
export function reverseWordMask(mask) {
    const last = mask[0];
    return (last === 3 || last === 7) && mask.every((v, i) => v === (i ^ last));
}
export function selectReverseSwizzle(m, expr) {
    const shuffle = b.getExpressionInfo(expr);
    if (!reverseWordMask(shuffle.mask))
        return expr;
    const kind = b.getExpressionId(shuffle.right);
    if (kind !== b.LocalGetId && kind !== b.ConstId)
        return expr;
    return m.i8x16.swizzle(shuffle.left, m.v128.const(shuffle.mask));
}
export function preferOneInputSwizzle() {
    const setting = process.env["AS_SIMD_ONE_INPUT_SWIZZLE"];
    return setting === undefined ? simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" : setting === "1";
}
export function hasDedicatedShuffle(indices) {
    const start = indices[0];
    return indices.every((i, lane) => i === ((lane + start) & 15)) ||
        ((start === 1 || start === 2) && indices.every((i, lane) => i === ((lane & ~3) | ((lane + start) & 3))));
}
function oneInputByteShuffle({ mask, left, right }) {
    const a = b.getExpressionInfo(left);
    const c = b.getExpressionInfo(right);
    const inert = (n) => n.id === b.ConstId || n.id === b.LocalGetId;
    const duplicate = c.id === b.LocalGetId && (a.id === b.LocalGetId || a.id === b.LocalSetId && a.isTee) &&
        a.index === c.index;
    let input;
    if (duplicate || (inert(c) && mask.every(i => i < 16)))
        input = left;
    else if (inert(a) && mask.every(i => i >= 16))
        input = right;
    else
        return;
    return { input, indices: mask.map(i => i & 15) };
}
export function selectOneInputSwizzle(m, expr) {
    const match = oneInputByteShuffle(b.getExpressionInfo(expr));
    if (!match)
        return expr;
    const { input, indices } = match;
    if (hasDedicatedShuffle(indices))
        return expr;
    return m.i8x16.swizzle(input, m.v128.const(indices));
}
export function matchWordByteRotate(expr) {
    const match = expr.id === b.SIMDShuffleId ? oneInputByteShuffle(expr)
        : constantByteSwizzle(expr);
    if (!match)
        return;
    const { input, indices } = match;
    const low = indices[0] & 7, high = indices[8] & 7;
    if (!low && !high)
        return;
    if (!indices.every((byte, i) => byte === ((i & 8) | ((i + (i < 8 ? low : high)) & 7))))
        return;
    return { input, distances: [8 * low, 8 * high] };
}
function constantByteSwizzle(expr) {
    const op = expr;
    if (op.id !== b.BinaryId || op.op !== b.SwizzleVecI8x16)
        return;
    const mask = b.getExpressionInfo(op.right);
    if (mask.id !== b.ConstId)
        return;
    return { input: op.left, indices: mask.value };
}
export function selectRotate8Shifts(m, expr, func) {
    const { mask, left, right } = b.getExpressionInfo(expr);
    const bytes = mask[0];
    if ((bytes !== 1 && bytes !== 3) ||
        !mask.every((byte, i) => byte === ((i & ~3) | ((i + bytes) & 3))))
        return expr;
    const secondId = b.getExpressionId(right);
    if (secondId !== b.LocalGetId && secondId !== b.ConstId)
        return expr;
    const value = b.getExpressionInfo(left);
    let first = left;
    let saved;
    if (value.id === b.LocalGetId || (value.id === b.LocalSetId && value.isTee)) {
        saved = value.index;
    }
    else {
        const raw = b;
        saved = raw._BinaryenFunctionAddVar(func, b.v128);
        first = m.local.tee(saved, left, b.v128);
    }
    return m.v128.or(m.i32x4.shr_u(first, m.i32.const(8 * bytes)), m.i32x4.shl(m.local.get(saved, b.v128), m.i32.const(32 - 8 * bytes)));
}
