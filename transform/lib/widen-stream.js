import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const local = (expr) => node(expr, b.LocalGetId)?.index;
const literal = (expr) => node(expr, b.ConstId)?.value;
const widen = new Map([
    [b.Load8x8UVec128, (m, v, high) => high ? m.i16x8.extend_high_i8x16_u(v) : m.i16x8.extend_low_i8x16_u(v)],
    [b.Load8x8SVec128, (m, v, high) => high ? m.i16x8.extend_high_i8x16_s(v) : m.i16x8.extend_low_i8x16_s(v)],
    [b.Load16x4UVec128, (m, v, high) => high ? m.i32x4.extend_high_i16x8_u(v) : m.i32x4.extend_low_i16x8_u(v)],
    [b.Load16x4SVec128, (m, v, high) => high ? m.i32x4.extend_high_i16x8_s(v) : m.i32x4.extend_low_i16x8_s(v)],
    [b.Load32x2UVec128, (m, v, high) => high ? m.i64x2.extend_high_i32x4_u(v) : m.i64x2.extend_low_i32x4_u(v)],
    [b.Load32x2SVec128, (m, v, high) => high ? m.i64x2.extend_high_i32x4_s(v) : m.i64x2.extend_low_i32x4_s(v)],
]);
class WideningInput extends ExpressionRewriter {
    replacement;
    load;
    budget = 48;
    valid = true;
    constructor(module, replacement) {
        super(module);
        this.replacement = replacement;
    }
    match(value) {
        this.visit(value);
        return this.valid ? this.load : undefined;
    }
    replace(value) {
        return this.visit(this.module.copyExpression(value));
    }
    visit(expr) {
        if (!this.valid)
            return expr;
        const info = b.getExpressionInfo(expr);
        if (info.id === b.SIMDLoadId && info.type === b.v128 && !this.load &&
            widen.has(info.op)) {
            this.load = info;
            return this.replacement?.() ?? expr;
        }
        if (--this.budget < 0) {
            this.valid = false;
            return expr;
        }
        if (info.id === b.ConstId || info.id === b.LocalGetId && info.type === b.v128)
            return expr;
        if (info.type === b.v128 && (info.id === b.UnaryId || info.id === b.BinaryId ||
            info.id === b.SIMDShuffleId || info.id === b.SIMDShiftId || info.id === b.SIMDTernaryId ||
            info.id === b.LocalSetId && info.isTee))
            return super.visit(expr);
        this.valid = false;
        return expr;
    }
    rewrite(expr) {
        return expr;
    }
}
function repeatedByte(value) {
    const or = node(value, b.BinaryId);
    if (or?.op !== b.OrVec128)
        return;
    const left = node(or.left, b.SIMDShiftId);
    const right = node(or.right, b.SIMDShiftId);
    if (left?.op !== b.ShlVecI16x8 || right?.op !== b.ShrUVecI16x8)
        return;
    const tee = node(left.vec, b.LocalSetId);
    if (!tee?.isTee || local(right.vec) !== tee.index ||
        node(tee.value, b.SIMDLoadId)?.op !== b.Load8x8UVec128)
        return;
    const shift = literal(left.shift);
    if (typeof shift !== "number" || shift < 1 || shift > 7 || literal(right.shift) !== 8 - shift)
        return;
    return { slot: tee.index, shift: 8 - shift };
}
export function scheduleWideningStream(m, func, body, count, savedCount, label, width, duplication) {
    if (body.length !== 3 || !m.hasMemory() || m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes))
        return 0;
    const store = node(body[0], b.StoreId);
    if (!store || store.isAtomic || store.bytes !== 16 || b.getExpressionType(store.value) !== b.v128)
        return 0;
    const load = new WideningInput(m).match(store.value);
    const src = load && local(load.ptr);
    const dst = local(store.ptr);
    if (!load || src === undefined || dst === undefined || src === dst ||
        [src, dst].some(index => index === count || index === savedCount))
        return 0;
    const repeated = duplication !== "off" ? repeatedByte(store.value) : undefined;
    if (duplication === "require" && !repeated)
        return 0;
    const steps = new Map();
    for (const expr of body.slice(1)) {
        const set = node(expr, b.LocalSetId);
        const add = set && node(set.value, b.BinaryId);
        if (!set || set.isTee || add?.op !== b.AddInt32 || local(add.left) !== set.index)
            return 0;
        const step = literal(add.right);
        if (typeof step !== "number")
            return 0;
        steps.set(set.index, step);
    }
    if (steps.get(src) !== 8 || steps.get(dst) !== 16)
        return 0;
    const srcOffset = load.offset >>> 0;
    const dstOffset = store.offset >>> 0;
    if (srcOffset > 0xffffffff - width * 8 || dstOffset > 0xffffffff - width * 16)
        return 0;
    const addVar = (type) => raw._BinaryenFunctionAddVar(func, type);
    const packed = addVar(b.v128), groups = addVar(b.i32);
    const sourceStart = addVar(b.i64), sourceEnd = addVar(b.i64);
    const targetStart = addVar(b.i64), targetEnd = addVar(b.i64), limit = addVar(b.i64);
    const read = () => m.local.get(packed, b.v128);
    const get = (index) => m.local.get(index, b.i32);
    const start = (index, offset) => m.i64.add(m.i64.extend_u(get(index)), m.i64.const(offset));
    const end = (index, shift) => m.i64.add(m.local.get(index, b.i64), m.i64.shl(m.i64.extend_u(get(count)), m.i64.const(shift)));
    const fits = (index) => m.i64.le_u(m.local.get(index, b.i64), m.local.get(limit, b.i64));
    const before = (a, d) => m.i64.le_u(m.local.get(a, b.i64), m.local.get(d, b.i64));
    const schedule = [];
    for (let i = 0; i < width; i += 2) {
        schedule.push(m.local.set(packed, m.v128.load(srcOffset + i * 8, load.align, get(src))));
        for (const high of [false, true]) {
            const extend = () => widen.get(load.op)(m, read(), high);
            let value;
            if (repeated) {
                const mask = Array.from({ length: 16 }, (_, lane) => (high ? 8 : 0) + (lane >> 1) + (lane & 1) * 16);
                value = m.block(null, [
                    m.local.set(repeated.slot, extend()),
                    m.i16x8.shr_u(m.i8x16.shuffle(read(), read(), mask), m.i32.const(repeated.shift)),
                ], b.v128);
            }
            else
                value = new WideningInput(m, extend).replace(store.value);
            schedule.push(m.v128.store(dstOffset + (i + Number(high)) * 16, store.align, get(dst), value));
        }
    }
    const valid = m.i32.and(m.i32.and(fits(sourceEnd), fits(targetEnd)), m.i32.or(before(sourceEnd, targetStart), before(targetEnd, sourceStart)));
    return m.if(m.i32.ge_u(get(count), m.i32.const(width * 4)), m.block(null, [
        m.local.set(sourceStart, start(src, srcOffset)), m.local.set(targetStart, start(dst, dstOffset)),
        m.local.set(sourceEnd, end(sourceStart, 3)), m.local.set(targetEnd, end(targetStart, 4)),
        m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
        m.if(valid, m.block(null, [
            m.local.set(groups, m.i32.shr_u(get(count), m.i32.const(Math.log2(width)))),
            m.local.set(count, m.i32.and(get(count), m.i32.const(width - 1))),
            m.loop(label, m.block(null, [
                ...schedule,
                m.local.set(src, m.i32.add(get(src), m.i32.const(width * 8))),
                m.local.set(dst, m.i32.add(get(dst), m.i32.const(width * 16))),
                m.br(label, m.local.tee(groups, m.i32.sub(get(groups), m.i32.const(1)), b.i32)),
            ])),
        ])),
    ]));
}
