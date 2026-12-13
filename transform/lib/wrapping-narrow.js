import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { LocalReadCounts } from "./mixed-lanes.js";
function pureAddress(expr, remaining = 12) {
    if (!remaining)
        return false;
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LocalGetId || n.id === b.ConstId)
        return true;
    return (n.id === b.BinaryId &&
        (n.op === b.AddInt32 ||
            n.op === b.SubInt32 ||
            n.op === b.MulInt32 ||
            n.op === b.ShlInt32) &&
        pureAddress(n.left, remaining - 1) &&
        pureAddress(n.right, remaining - 1));
}
export function fuseWrappingNarrow(m, expr, func) {
    const narrow = b.getExpressionInfo(expr);
    let bits;
    if (narrow.op === b.NarrowUVecI32x4ToVecI16x8)
        bits = 16;
    else if (narrow.op === b.NarrowUVecI16x8ToVecI8x16)
        bits = 8;
    else
        return expr;
    const wideBits = bits === 8 ? 16 : 32;
    const mask = (1 << bits) - 1;
    const masked = (value) => {
        const n = b.getExpressionInfo(value);
        return n.id === b.BinaryId && n.op === b.AndVec128 ? n : undefined;
    };
    const low = masked(narrow.left), high = masked(narrow.right);
    if (!low || !high)
        return expr;
    let loMask = low.right, hiMask = high.right;
    let left = low.left, right = high.left;
    const untee = (value) => {
        const n = b.getExpressionInfo(value);
        return n.id === b.LocalSetId && n.isTee ? n : undefined;
    };
    if (integerSplat(m, untee(loMask)?.value ?? loMask, wideBits) !== mask)
        [left, loMask] = [loMask, left];
    const maskTee = untee(loMask);
    if (integerSplat(m, maskTee?.value ?? loMask, wideBits) !== mask)
        return expr;
    if (maskTee && left !== low.left)
        return expr;
    const highMask = (v) => {
        if (!maskTee)
            return integerSplat(m, v, wideBits) === mask;
        const get = b.getExpressionInfo(v);
        return get.id === b.LocalGetId && get.index === maskTee.index;
    };
    if (!highMask(hiMask))
        [right, hiMask] = [hiMask, right];
    if (!highMask(hiMask))
        return expr;
    const seen = new Set();
    const small = bits === 8 ? m.i8x16 : m.i16x8;
    const leftShift = bits === 8 ? b.ShlVecI16x8 : b.ShlVecI32x4;
    const logicalShift = bits === 8 ? b.ShrUVecI16x8 : b.ShrUVecI32x4;
    const arithmeticShift = bits === 8 ? b.ShrSVecI16x8 : b.ShrSVecI32x4;
    const count = (expr) => {
        const n = b.getExpressionInfo(expr);
        return n.id === b.ConstId && n.type === b.i32 ? Number(n.value) & (wideBits - 1) : -1;
    };
    const merges = new Map([
        [bits === 8 ? b.AddVecI16x8 : b.AddVecI32x4, small.add],
        [bits === 8 ? b.SubVecI16x8 : b.SubVecI32x4, small.sub],
        [b.AndVec128, m.v128.and],
        [b.OrVec128, m.v128.or],
        [b.XorVec128, m.v128.xor],
    ]);
    if (bits === 16)
        merges.set(b.MulVecI32x4, m.i16x8.mul);
    const lowExtends = bits === 8
        ? [b.ExtendLowSVecI8x16ToVecI16x8, b.ExtendLowUVecI8x16ToVecI16x8]
        : [b.ExtendLowSVecI16x8ToVecI32x4, b.ExtendLowUVecI16x8ToVecI32x4];
    const highExtends = bits === 8
        ? [b.ExtendHighSVecI8x16ToVecI16x8, b.ExtendHighUVecI8x16ToVecI16x8]
        : [b.ExtendHighSVecI16x8ToVecI32x4, b.ExtendHighUVecI16x8ToVecI32x4];
    const reuse = (first, second) => {
        const lo = b.getExpressionInfo(first);
        const hi = b.getExpressionInfo(second);
        if (hi.id !== b.LocalGetId ||
            lo.index !== hi.index ||
            hi.index === maskTee?.index)
            return 0;
        if (lo.id === b.LocalSetId && lo.isTee && !seen.has(lo.index)) {
            const load = b.getExpressionInfo(lo.value);
            if (load.id !== b.LoadId ||
                load.type !== b.v128 ||
                load.isAtomic ||
                !pureAddress(load.ptr))
                return 0;
        }
        else if (lo.id !== b.LocalGetId)
            return 0;
        seen.add(hi.index);
        return first;
    };
    const lowBytes = (expr) => {
        const value = b.getExpressionInfo(expr);
        if (value.id === b.ConstId && Array.isArray(value.value))
            return value.value.filter((_, i) => i % (wideBits / 8) < bits / 8);
        const splat = integerSplat(m, expr, wideBits);
        if (splat === undefined)
            return;
        return Array.from({ length: 8 }, (_, i) => (splat >>> (8 * (i % (bits / 8)))) & 255);
    };
    function widenedRotate(node, extend) {
        if (node.id !== b.BinaryId || node.op !== b.OrVec128)
            return;
        const a = b.getExpressionInfo(node.left);
        const c = b.getExpressionInfo(node.right);
        if (a.id !== b.SIMDShiftId || c.id !== b.SIMDShiftId ||
            a.op !== leftShift || c.op !== logicalShift)
            return;
        const distance = count(a.shift), rest = count(c.shift);
        if (distance <= 0 || rest <= 0 || distance + rest !== bits)
            return;
        const saved = untee(a.vec);
        if (!saved)
            return;
        const read = b.getExpressionInfo(c.vec);
        if (read.id !== b.LocalGetId || read.index !== saved.index)
            return;
        const from = b.getExpressionInfo(saved.value);
        if (from.id !== b.UnaryId || from.op !== extend)
            return;
        return { distance, assignment: a.vec, local: saved.index, input: from.value };
    }
    let reads;
    function mergeRotate(lo, hi) {
        if (!func)
            return 0;
        const a = widenedRotate(lo, lowExtends[1]), c = a && widenedRotate(hi, highExtends[1]);
        if (!a || !c || a.distance !== c.distance || a.local === c.local || seen.has(a.local))
            return 0;
        const input = b.getExpressionInfo(a.input);
        if ((input.id !== b.LocalGetId && input.id !== b.LocalSetId) || input.index === a.local)
            return 0;
        if (!reads) {
            reads = new LocalReadCounts(m);
            reads.scan(func);
        }
        const consumed = c.local === input.index ? 2 : 1;
        if (!reads.complete || reads.counts.get(c.local) !== consumed || !reuse(a.input, c.input))
            return 0;
        const read = () => m.local.get(input.index, b.v128);
        const value = m.block(null, [m.drop(a.assignment), read()], b.v128);
        return m.v128.or(small.shl(value, m.i32.const(a.distance)), small.shr_u(read(), m.i32.const(bits - a.distance)));
    }
    let budget = 48;
    function merge(low, high) {
        if (--budget < 0)
            return 0;
        const constant = untee(low);
        if (constant &&
            !seen.has(constant.index) &&
            constant.index !== maskTee?.index) {
            const get = b.getExpressionInfo(high);
            if (get.id === b.LocalGetId && get.index === constant.index) {
                const bytes = lowBytes(constant.value);
                if (bytes) {
                    seen.add(constant.index);
                    return m.block(null, [m.drop(low), m.v128.const([...bytes, ...bytes])], b.v128);
                }
            }
        }
        const aBytes = lowBytes(low);
        const cBytes = aBytes && lowBytes(high);
        if (aBytes && cBytes)
            return m.v128.const([...aBytes, ...cBytes]);
        const lo = b.getExpressionInfo(low);
        const hi = b.getExpressionInfo(high);
        if (lo.id !== hi.id)
            return 0;
        if (lo.id === b.SIMDShiftId) {
            const a = lo;
            const c = hi;
            const n = count(a.shift);
            if (n < 0 || n >= bits || n !== count(c.shift) || a.op !== c.op)
                return 0;
            if (a.op === leftShift) {
                const input = merge(a.vec, c.vec);
                return input ? small.shl(input, m.i32.const(n)) : 0;
            }
            if (a.op !== logicalShift && a.op !== arithmeticShift)
                return 0;
            const lowExtend = b.getExpressionInfo(a.vec);
            const highExtend = b.getExpressionInfo(c.vec);
            if (lowExtend.id !== b.UnaryId || highExtend.id !== b.UnaryId)
                return 0;
            const extension = lowExtends.indexOf(lowExtend.op);
            if (extension < 0 || highExtend.op !== highExtends[extension])
                return 0;
            const input = reuse(lowExtend.value, highExtend.value);
            if (!input)
                return 0;
            return (extension === 0 ? small.shr_s : small.shr_u)(input, m.i32.const(n));
        }
        if (lo.id === b.UnaryId &&
            lowExtends.includes(lo.op) &&
            highExtends.includes(hi.op)) {
            return reuse(lo.value, hi.value);
        }
        if (lo.id !== b.BinaryId)
            return 0;
        const rotate = mergeRotate(lo, hi);
        if (rotate)
            return rotate;
        if (bits === 16 &&
            (lo.op === b.ExtMulLowSVecI32x4 || lo.op === b.ExtMulLowUVecI32x4) &&
            (hi.op === b.ExtMulHighSVecI32x4 || hi.op === b.ExtMulHighUVecI32x4)) {
            const a = reuse(lo.left, hi.left);
            const c = a && reuse(lo.right, hi.right);
            return c ? m.i16x8.mul(a, c) : 0;
        }
        const emit = lo.op === hi.op && merges.get(lo.op);
        if (!emit)
            return 0;
        const a = merge(lo.left, hi.left);
        const c = a && merge(lo.right, hi.right);
        return c ? emit(a, c) : 0;
    }
    const merged = merge(left, right);
    if (!merged)
        return expr;
    if (!maskTee)
        return merged;
    const preserve = m.block(null, [m.drop(loMask), m.v128.const(Array(16).fill(255))], b.v128);
    return m.v128.and(merged, preserve);
}
