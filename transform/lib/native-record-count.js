import b from "assemblyscript/binaryen";
import { wholeVectorEquality } from "./vector-equality.js";
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const local = (expr) => as(expr, b.LocalGetId)?.index;
export function recordCountUpdate(m, expr) {
    const update = as(expr, b.LocalSetId);
    const sum = update && as(update.value, b.BinaryId);
    if (!update || update.isTee || sum?.op !== b.AddInt32)
        return;
    const term = local(sum.left) === update.index ? sum.right : local(sum.right) === update.index ? sum.left : 0;
    if (!term)
        return;
    const scalar = b.getExpressionId(term) === b.BinaryId ? wholeVectorEquality(m, term) : term;
    const invert = as(scalar, b.UnaryId);
    const compareZero = as(scalar, b.BinaryId);
    const normalizes = compareZero?.op === b.NeInt32 || compareZero?.op === b.EqInt32;
    const rightZero = normalizes && as(compareZero.right, b.ConstId)?.value === 0;
    const leftZero = normalizes && as(compareZero.left, b.ConstId)?.value === 0;
    const equal = invert?.op === b.EqZInt32 || ((leftZero || rightZero) && compareZero?.op === b.EqInt32);
    const test = rightZero ? compareZero.left : leftZero ? compareZero.right :
        invert?.op === b.EqZInt32 ? invert.value : scalar;
    const pred = as(test, b.UnaryId);
    const pair = pred && as(pred.value, b.BinaryId);
    return pred?.op === b.AnyTrueVec128 ? { update, equal, value: pred.value, pair } : undefined;
}
export function batchNativeRecordCount(m, func, body, counter, saved, label, schedule) {
    if (body.length < 2 || body.length > 3)
        return 0;
    const count = recordCountUpdate(m, body[0]);
    if (!count)
        return 0;
    const { update, equal } = count;
    let pair = count.pair;
    let sampled;
    if (pair?.op === b.AndVec128) {
        const rightMask = as(pair.right, b.ConstId);
        sampled = rightMask ? pair.right : as(pair.left, b.ConstId) ? pair.left : undefined;
        pair = sampled === undefined ? undefined :
            as(sampled === pair.right ? pair.left : pair.right, b.BinaryId);
    }
    if (pair?.op !== b.XorVec128)
        return 0;
    const cursors = [];
    for (const expr of body.slice(1)) {
        const advance = as(expr, b.LocalSetId);
        const add = advance && as(advance.value, b.BinaryId);
        if (!advance || advance.isTee || add?.op !== b.AddInt32 || local(add.left) !== advance.index ||
            as(add.right, b.ConstId)?.value !== 16)
            return 0;
        cursors.push(advance.index);
    }
    const changing = new Set([counter, saved, update.index, ...cursors]);
    if (changing.size !== 3 + cursors.length || !m.hasMemory() || m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes))
        return 0;
    const width = schedule === "pairs8" ? 8 : 4;
    const get = (i) => m.local.get(i, b.i32);
    const maxOffsets = new Map();
    function operand(expr, offset) {
        const info = b.getExpressionInfo(expr);
        if (info.type !== b.v128)
            return 0;
        if (info.id === b.ConstId || info.id === b.LocalGetId) {
            if (info.id === b.LocalGetId && changing.has(info.index))
                return 0;
            return m.copyExpression(expr);
        }
        if (info.id === b.LoadId) {
            const load = info;
            const base = local(load.ptr);
            const at = load.offset >>> 0;
            if (load.isAtomic || load.bytes !== 16 || base === undefined || !cursors.includes(base) ||
                at > 0xffffffff - width * 16)
                return 0;
            maxOffsets.set(base, Math.max(maxOffsets.get(base) ?? 0, at));
            return m.v128.load(at + offset, load.align, get(base));
        }
        if (info.id !== b.BinaryId)
            return 0;
        const bitwise = info;
        const combine = bitwise.op === b.AndVec128 ? m.v128.and : bitwise.op === b.OrVec128 ? m.v128.or :
            bitwise.op === b.XorVec128 ? m.v128.xor : bitwise.op === b.AndNotVec128 ? m.v128.andnot : undefined;
        if (!combine)
            return 0;
        const a = operand(bitwise.left, offset), c = operand(bitwise.right, offset);
        return a && c ? combine(a, c) : 0;
    }
    const narrow = schedule === "narrow4";
    const masks = [];
    for (let i = 0; i < width; ++i) {
        const a = operand(pair.left, 16 * i), c = operand(pair.right, 16 * i);
        if (!a || !c)
            return 0;
        const eq = narrow ? m.i32x4.eq : m.i64x2.eq;
        masks.push(sampled === undefined ? eq(a, c) :
            eq(m.v128.and(m.v128.xor(a, c), m.copyExpression(sampled)), m.v128.const(Array(16).fill(0))));
    }
    if (!maxOffsets.size)
        return 0;
    const tests = packRecordMasks(m, masks, narrow, equal);
    const total = b
        ._BinaryenFunctionAddVar(func, b.v128);
    const vec = () => m.local.get(total, b.v128);
    const lane = narrow ? m.i32x4 : m.i64x2;
    const inside = tests.map(mask => m.local.set(total, lane.sub(vec(), mask)));
    const enough = () => m.i32.ge_u(get(counter), m.i32.const(width));
    const size = () => m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4));
    const fits = [...maxOffsets].map(([base, offset]) => m.i64.le_u(m.i64.add(m.i64.add(m.i64.extend_u(get(base)), size()), m.i64.const(offset)), m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))));
    const extract = narrow
        ? m.i32.add(m.i32.add(m.i32x4.extract_lane(vec(), 0), m.i32x4.extract_lane(vec(), 1)), m.i32.add(m.i32x4.extract_lane(vec(), 2), m.i32x4.extract_lane(vec(), 3)))
        : m.i32.wrap(m.i64.add(m.i64x2.extract_lane(vec(), 0), m.i64x2.extract_lane(vec(), 1)));
    return m.if(m.if(enough(), fits.reduce((a, c) => m.i32.and(a, c)), m.i32.const(0)), m.block(null, [
        m.local.set(total, m.v128.const(new Uint8Array(16))),
        m.loop(label, m.block(null, [
            ...inside,
            ...cursors.map(index => m.local.set(index, m.i32.add(get(index), m.i32.const(width * 16)))),
            m.local.set(counter, m.i32.sub(get(counter), m.i32.const(width))),
            m.br(label, enough()),
        ])),
        m.local.set(update.index, m.i32.add(get(update.index), extract)),
    ]));
}
export function packRecordMasks(m, masks, narrow, equal) {
    const tests = [];
    if (narrow) {
        const low = m.i16x8.narrow_i32x4_s(masks[0], masks[1]);
        const high = m.i16x8.narrow_i32x4_s(masks[2], masks[3]);
        const packed = m.i8x16.narrow_i16x8_s(low, high);
        const full = m.i32x4.splat(m.i32.const(-1));
        tests.push(equal ? m.i32x4.eq(packed, full) : m.i32x4.ne(packed, full));
    }
    else {
        for (let i = 0; i < masks.length; i += 2) {
            const packed = m.i8x16.shuffle(masks[i], masks[i + 1], [0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27]);
            const full = m.i64x2.splat(m.i64.const(-1));
            tests.push(equal ? m.i64x2.eq(packed, full) : m.i64x2.ne(packed, full));
        }
    }
    return tests;
}
