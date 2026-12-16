import b from "assemblyscript/binaryen";
import { packedPredicate } from "./packed-predicate.js";
import { signedSignInput } from "./sign-threshold.js";
import { packedComparisonThreshold } from "./saturated-threshold.js";
const raw = b;
export function countedSigns(expr, op = b.BitmaskVecI16x8) {
    const count = b.getExpressionInfo(expr);
    if (count.id !== b.UnaryId || count.op !== b.PopcntInt32)
        return 0;
    const mask = b.getExpressionInfo(count.value);
    return mask.id === b.UnaryId && mask.op === op
        ? mask.value
        : 0;
}
const wideSignPresets = new Map([
    ["v8", "shuffle"],
    ["jsc", "swar"],
    ["wago", "narrow"],
]);
export function wideSignSchedule(engine = "") {
    const value = process.env["AS_SIMD_WIDE_SIGN_COUNTS"] ?? wideSignPresets.get(engine);
    return value === "shuffle" || value === "narrow" || value === "swar" ? value : undefined;
}
const highHalfwords = [2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31];
const highBytes = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31];
const wordSignBytes = [3, 7, 11, 15, 19, 23, 27, 31, 0, 0, 0, 0, 0, 0, 0, 0];
export function packSignMasks(m, func, expr, schedule, wordSchedule = schedule) {
    const join = b.getExpressionInfo(expr);
    if (join.id !== b.BinaryId || (join.op !== b.OrInt32 && join.op !== b.XorInt32 && join.op !== b.AddInt32))
        return expr;
    const lo = b.getExpressionInfo(join.left);
    if (lo.id !== b.UnaryId || (lo.op !== b.BitmaskVecI16x8 && lo.op !== b.BitmaskVecI32x4))
        return expr;
    const shift = b.getExpressionInfo(join.right);
    if (shift.id !== b.BinaryId || shift.op !== b.ShlInt32)
        return expr;
    const hi = b.getExpressionInfo(shift.left);
    const distance = b.getExpressionInfo(shift.right);
    const words = lo.op === b.BitmaskVecI32x4;
    if (hi.id !== b.UnaryId || hi.op !== lo.op || distance.id !== b.ConstId ||
        distance.value !== (words ? 4 : 8))
        return expr;
    if (words) {
        if (!wordSchedule)
            return expr;
        schedule = wordSchedule;
    }
    const signLo = signedSignInput(m, lo), signHi = signedSignInput(m, hi);
    const left = signLo?.negative ? signLo.input : lo.value;
    const right = signHi?.negative ? signHi.input : hi.value;
    if (!words && schedule !== "mixed" && process.env["AS_SIMD_PACK_PREDICATES"] !== "0") {
        const shared = packedPredicate(m, func, left, right);
        if (shared)
            return m.i8x16.bitmask(shared);
    }
    if (schedule === "mixed") {
        const packed = m.i8x16.shuffle(left, right, words ? wordSignBytes : highBytes);
        const gather = (value, lane) => m.i32.wrap(m.i64.shr_u(m.i64.mul(m.i64.and(m.i64x2.extract_lane(value, lane), m.i64.const(0x8080808080808080n)), m.i64.const(0x0002040810204081n)), m.i64.const(56)));
        if (words)
            return gather(packed, 0);
        if (!func)
            return expr;
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        return m.i32.or(gather(m.local.tee(slot, packed, b.v128), 0), m.i32.shl(gather(m.local.get(slot, b.v128), 1), m.i32.const(8)));
    }
    if (words)
        return m.i16x8.bitmask(schedule === "narrow" ? m.i16x8.narrow_i32x4_s(left, right) :
            m.i8x16.shuffle(left, right, highHalfwords));
    return m.i8x16.bitmask(schedule === "narrow" ? m.i8x16.narrow_i16x8_s(left, right) :
        m.i8x16.shuffle(left, right, highBytes));
}
export function fuseWideSignCounts(m, expr, schedule) {
    const sum = b.getExpressionInfo(expr);
    if (sum.op !== b.AddInt32)
        return expr;
    const vectors = [];
    let accumulator = 0;
    function collect(value, depth) {
        if (depth > 4 || vectors.length === 4)
            return false;
        const vector = countedSigns(value, b.BitmaskVecI32x4);
        if (vector) {
            vectors.push(vector);
            return true;
        }
        const node = b.getExpressionInfo(value);
        if (node.id === b.BinaryId && node.op === b.AddInt32)
            return collect(node.left, depth + 1) && collect(node.right, depth + 1);
        if (accumulator || vectors.length)
            return false;
        accumulator = value;
        return true;
    }
    if (!collect(expr, 0) || vectors.length !== 4)
        return expr;
    const [a, c, d, e] = vectors;
    const total = schedule === "swar"
        ? countPackedWords(m, a, c, d, e)
        : countPackedVector(m, a, c, d, e, schedule);
    return accumulator ? m.i32.add(accumulator, total) : total;
}
function countPackedWords(m, a, c, d, e) {
    const word = (left, right) => m.i64x2.extract_lane(m.i8x16.shuffle(left, right, wordSignBytes), 0);
    const low = m.i64.and(word(a, c), m.i64.const(0x8080808080808080n));
    const high = m.i64.and(m.i64.shr_u(word(d, e), m.i64.const(1)), m.i64.const(0x4040404040404040n));
    return m.i32.wrap(m.i64.popcnt(m.i64.or(low, high)));
}
function countPackedVector(m, a, c, d, e, schedule) {
    const pair = (left, right) => schedule === "shuffle"
        ? m.i8x16.shuffle(left, right, highHalfwords)
        : m.i16x8.narrow_i32x4_s(left, right);
    const low = pair(a, c), high = pair(d, e);
    const signs = schedule === "shuffle"
        ? m.i8x16.shuffle(low, high, highBytes)
        : m.i8x16.narrow_i16x8_s(low, high);
    return m.i32.popcnt(m.i8x16.bitmask(signs));
}
function pairedMaskCounts(expr) {
    const sum = b.getExpressionInfo(expr);
    if (sum.op !== b.AddInt32)
        return;
    const right = countedSigns(sum.right);
    if (!right)
        return;
    let left = countedSigns(sum.left), accumulator = 0;
    if (!left) {
        const partial = b.getExpressionInfo(sum.left);
        if (partial.id !== b.BinaryId || partial.op !== b.AddInt32)
            return;
        left = countedSigns(partial.right);
        if (!left)
            return;
        accumulator = partial.left;
    }
    return { left, right, accumulator };
}
export function fuseMaskCounts(m, expr, func = 0) {
    const pair = pairedMaskCounts(expr);
    if (!pair)
        return expr;
    const { left, right, accumulator } = pair;
    const shared = process.env["AS_SIMD_PACK_PREDICATES"] !== "0" &&
        packedPredicate(m, func, left, right);
    const packed = shared || m.i8x16.narrow_i16x8_s(left, right);
    const count = m.i32.popcnt(m.i8x16.bitmask(packed));
    return accumulator ? m.i32.add(accumulator, count) : count;
}
export function fuseNarrowThresholdCounts(m, func, expr, mixed) {
    const pair = pairedMaskCounts(expr);
    if (!pair || (mixed && !func))
        return expr;
    const plans = [pair.left, pair.right].map(value => packedComparisonThreshold(m, value));
    const shifts = plans.map(plan => plan && !plan.signed && plan.bits === 16 ? Math.log2(plan.cutoff + 1) - 7 : NaN);
    if (shifts.some(shift => !Number.isInteger(shift) || shift < 0 || shift > 8))
        return expr;
    const values = plans.map((plan, i) => {
        const input = plan.input;
        return shifts[i] ? m.i16x8.shr_u(input, m.i32.const(shifts[i])) :
            m.i16x8.min_u(input, m.i16x8.splat(m.i32.const(255)));
    });
    const packed = m.i8x16.narrow_i16x8_u(values[0], values[1]);
    let count;
    if (mixed) {
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        const lo = m.i64.and(m.i64x2.extract_lane(m.local.tee(slot, packed, b.v128), 0), m.i64.const(0x8080808080808080n));
        const hi = m.i64.and(m.i64.shr_u(m.i64x2.extract_lane(m.local.get(slot, b.v128), 1), m.i64.const(1)), m.i64.const(0x4040404040404040n));
        const flip = (plans[0].greater ? 0n : 0x8080808080808080n) | (plans[1].greater ? 0n : 0x4040404040404040n);
        const flags = m.i64.or(lo, hi);
        count = m.i32.wrap(m.i64.popcnt(flip ? m.i64.xor(flags, m.i64.const(flip)) : flags));
    }
    else {
        const flip = (plans[0].greater ? 0 : 255) | (plans[1].greater ? 0 : 65280);
        const mask = m.i8x16.bitmask(packed);
        count = m.i32.popcnt(flip ? m.i32.xor(mask, m.i32.const(flip)) : mask);
    }
    return pair.accumulator ? m.i32.add(pair.accumulator, count) : count;
}
