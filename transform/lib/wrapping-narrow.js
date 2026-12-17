import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";
import { LocalReadCounts } from "./mixed-lanes.js";
import { narrowRightShift } from "./narrow-shift.js";
import { mixedComparisonMask, narrowComparisonConstant, planPackedThreshold, reverseLaneRelation } from "./compare-width.js";
const instructions = b;
function comparisons(bits) {
    const vector = `VecI${bits}x${128 / bits}`;
    const ops = new Map();
    for (const [relation, prefix] of [["eq", "Eq"], ["ne", "Ne"]])
        ops.set(instructions[prefix + vector], { relation, signed: false });
    for (const [relation, prefix] of [["lt", "Lt"], ["le", "Le"], ["gt", "Gt"], ["ge", "Ge"]])
        for (const signed of [true, false])
            ops.set(instructions[prefix + (signed ? "S" : "U") + vector], { relation, signed });
    return ops;
}
const wideComparisons = { 16: comparisons(16), 32: comparisons(32) };
const floatRelations = new Map([
    [b.EqVecF32x4, "eq"], [b.NeVecF32x4, "ne"], [b.LtVecF32x4, "lt"],
    [b.LeVecF32x4, "le"], [b.GtVecF32x4, "gt"], [b.GeVecF32x4, "ge"],
]);
const signedWordComparisons = {
    eq: b.EqVecI32x4, ne: b.NeVecI32x4, lt: b.LtSVecI32x4,
    le: b.LeSVecI32x4, gt: b.GtSVecI32x4, ge: b.GeSVecI32x4,
};
function exactHalfwordCast(expr, ops) {
    const cast = b.getExpressionInfo(expr);
    if (cast.id !== b.UnaryId || (cast.op !== b.ConvertSVecI32x4ToVecF32x4 &&
        cast.op !== b.ConvertUVecI32x4ToVecF32x4))
        return;
    const word = b.getExpressionInfo(cast.value);
    if (word.id !== b.UnaryId || (word.op !== ops[1] &&
        (word.op !== ops[0] || cast.op !== b.ConvertSVecI32x4ToVecF32x4)))
        return;
    return { input: word.value, extension: cast.value, signed: word.op === ops[0] };
}
function exactHalfwordComparisons(a, c, extensions, mixedOnly) {
    const relation = floatRelations.get(a.op), high = floatRelations.get(c.op);
    if (!relation || !high)
        return;
    const left = exactHalfwordCast(a.left, extensions.low), right = exactHalfwordCast(a.right, extensions.low);
    if (!left || !right || mixedOnly && left.signed === right.signed)
        return;
    const highLeft = exactHalfwordCast(c.left, extensions.high), highRight = exactHalfwordCast(c.right, extensions.high);
    if (!highLeft || !highRight)
        return;
    const sameLocal = (low, high) => {
        const first = b.getExpressionInfo(low);
        const second = b.getExpressionInfo(high);
        return (first.id === b.LocalGetId || first.id === b.LocalSetId) &&
            second.id === b.LocalGetId && first.index === second.index;
    };
    const swap = relation !== high || !sameLocal(left.input, highLeft.input) || !sameLocal(right.input, highRight.input);
    if (swap && (relation !== reverseLaneRelation[high] ||
        !sameLocal(left.input, highRight.input) || !sameLocal(right.input, highLeft.input)))
        return;
    const op = signedWordComparisons[relation];
    return [
        { ...a, op, left: left.extension, right: right.extension },
        { ...c, op, left: (swap ? highRight : highLeft).extension, right: (swap ? highLeft : highRight).extension },
    ];
}
function packedThreshold(m, bits, low, high, signedExtension, signed, relation) {
    const wide = bits === 8 ? 16 : 32;
    const lanes = (expr) => {
        const splat = integerSplat(m, expr, wide);
        if (splat !== undefined)
            return Array(128 / wide).fill(splat);
        const n = b.getExpressionInfo(immutableConstantInput(m, expr));
        if (n.id !== b.ConstId || !Array.isArray(n.value))
            return;
        const view = new DataView(Uint8Array.from(n.value).buffer);
        return Array.from({ length: 128 / wide }, (_, lane) => bits === 8 ? view.getUint16(lane * 2, true) : view.getUint32(lane * 4, true));
    };
    const a = lanes(low), c = lanes(high);
    if (!a || !c)
        return;
    const { threshold, always, never } = planPackedThreshold(bits, [...a, ...c], signedExtension, signed, relation);
    const literal = (values) => m.v128.const(bits === 8 ? values :
        values.flatMap(value => [value & 255, value >>> 8]));
    return {
        bound: literal(threshold),
        finish(mask) {
            if (always.some(Boolean))
                mask = m.v128.or(mask, literal(always));
            if (never.some(Boolean))
                mask = m.v128.andnot(mask, literal(never));
            return mask;
        },
    };
}
function mergeComparisonMasks(m, bits, low, high, extensions, reuse, extended, floats, floatPairs = false, budget = { remaining: 48 }) {
    if (--budget.remaining < 0)
        return 0;
    if (b.getExpressionId(low) !== b.BinaryId || b.getExpressionId(high) !== b.BinaryId)
        return 0;
    const exact = bits === 16 && floatPairs && exactHalfwordComparisons(b.getExpressionInfo(low), b.getExpressionInfo(high), extensions, floatPairs === "mixed");
    const [a, c] = exact || [b.getExpressionInfo(floats?.lower(low, 0) ?? low),
        b.getExpressionInfo(floats?.lower(high, 0) ?? high)];
    if (a.id !== b.BinaryId || c.id !== b.BinaryId)
        return 0;
    const wide = bits === 8 ? 16 : 32;
    const small = bits === 8 ? m.i8x16 : m.i16x8;
    const ao = wideComparisons[wide].get(a.op), co = wideComparisons[wide].get(c.op);
    if (!ao || !co) {
        if (a.op !== c.op || (a.op !== b.AndVec128 && a.op !== b.OrVec128 && a.op !== b.XorVec128))
            return 0;
        const left = mergeComparisonMasks(m, bits, a.left, c.left, extensions, reuse, extended, floats, floatPairs, budget);
        const right = left && mergeComparisonMasks(m, bits, a.right, c.right, extensions, reuse, extended, floats, floatPairs, budget);
        if (!right)
            return 0;
        return a.op === b.AndVec128 ? m.v128.and(left, right) :
            a.op === b.OrVec128 ? m.v128.or(left, right) : m.v128.xor(left, right);
    }
    const extension = (value, ops) => {
        const n = b.getExpressionInfo(value);
        const kind = n.id === b.UnaryId ? ops.indexOf(n.op) : -1;
        return kind < 0 ? undefined : { input: n.value, signed: kind === 0 };
    };
    const leftA = extension(a.left, extensions.low), leftC = extension(c.left, extensions.high);
    const rightA = extension(a.right, extensions.low), rightC = extension(c.right, extensions.high);
    const pair = (x, y, keepAssignment = false) => x && y && x.signed === y.signed ? reuse(x.input, y.input, keepAssignment) : 0;
    let relation = ao.relation;
    let signedCompare;
    let left, right;
    let finish;
    if (leftA && leftC && rightA && rightC) {
        if (a.op !== c.op)
            return 0;
        const mixed = leftA.signed !== rightA.signed;
        if (mixed && !extended && !exact)
            return 0;
        const { checkLeft, truthWhenHigh } = mixedComparisonMask(relation, leftA.signed, ao.signed);
        left = pair(leftA, leftC, mixed && checkLeft);
        right = left && pair(rightA, rightC, mixed && !checkLeft);
        signedCompare = ao.signed && (mixed || leftA.signed);
        if (mixed && left && right) {
            const input = b.getExpressionInfo(checkLeft ? left : right);
            const sign = small.shr_s(m.local.get(input.index, b.v128), m.i32.const(bits - 1));
            finish = mask => truthWhenHigh ? m.v128.or(mask, sign) : m.v128.andnot(mask, sign);
        }
    }
    else {
        const first = leftA ?? rightA, second = leftC ?? rightC;
        if (!first || !second || ao.signed !== co.signed)
            return 0;
        relation = leftA ? ao.relation : reverseLaneRelation[ao.relation];
        if (relation !== (leftC ? co.relation : reverseLaneRelation[co.relation]))
            return 0;
        const low = leftA ? a.right : a.left, high = leftC ? c.right : c.left;
        const bound = integerSplat(m, low, wide);
        const signedExtension = first.signed;
        signedCompare = ao.signed && signedExtension;
        const threshold = bound === undefined || bound !== integerSplat(m, high, wide) ? undefined :
            narrowComparisonConstant(bits, signedExtension, bound);
        const packed = threshold === undefined && extended ? packedThreshold(m, bits, low, high, signedExtension, ao.signed, relation) : undefined;
        if (threshold === undefined && !packed)
            return 0;
        left = pair(first, second);
        right = packed ? packed.bound : small.splat(m.i32.const(threshold));
        finish = packed?.finish;
    }
    if (!left || !right)
        return 0;
    const compare = relation === "eq" || relation === "ne" ? small[relation] :
        small[`${relation}_${signedCompare ? "s" : "u"}`];
    const mask = compare(left, right);
    return finish ? finish(mask) : mask;
}
export function packBoundedNarrow(m, expr, swizzle) {
    const narrow = b.getExpressionInfo(expr);
    const width = narrow.op === b.NarrowUVecI32x4ToVecI16x8 ? 32 :
        narrow.op === b.NarrowUVecI16x8ToVecI8x16 ? 16 : 0;
    if (!width)
        return expr;
    const logicalShift = width === 32 ? b.ShrUVecI32x4 : b.ShrUVecI16x8;
    const fits = (value, bits, depth) => {
        if (bits >= width)
            return true;
        if (!depth)
            return false;
        const n = b.getExpressionInfo(value);
        if (n.id === b.LocalSetId && n.isTee)
            return fits(n.value, bits, depth - 1);
        if (n.id === b.SIMDShiftId) {
            const shift = n;
            if (shift.op !== logicalShift)
                return false;
            const distance = b.getExpressionInfo(shift.shift);
            return distance.id === b.ConstId && typeof distance.value === "number" &&
                fits(shift.vec, bits + (distance.value & (width - 1)), depth - 1);
        }
        const limit = 2 ** bits;
        if (n.id === b.BinaryId) {
            const { op, left, right } = n;
            if (op === b.OrVec128 || op === b.XorVec128)
                return fits(left, bits, depth - 1) && fits(right, bits, depth - 1);
            if (op === b.AndVec128)
                return (integerSplat(m, left, width) ?? limit) < limit ||
                    (integerSplat(m, right, width) ?? limit) < limit;
        }
        return (integerSplat(m, value, width) ?? limit) < limit;
    };
    const { left, right } = narrow;
    const a = b.getExpressionInfo(left);
    const c = b.getExpressionInfo(right);
    const repeated = c.id === b.LocalGetId && a.index === c.index &&
        (a.id === b.LocalGetId || a.id === b.LocalSetId && a.isTee);
    if (!fits(left, width / 2, 12) || !repeated && !fits(right, width / 2, 12))
        return expr;
    const single = repeated && swizzle;
    const bytes = width / 16;
    const indices = Array.from({ length: 16 }, (_, at) => (single ? 0 : (at & 8) * 2) + 2 * (at % 8 - at % bytes) + at % bytes);
    return single ? m.i8x16.swizzle(left, m.v128.const(indices)) : m.i8x16.shuffle(left, right, indices);
}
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
function reuseHalf(first, second, seen, maskLocal) {
    const lo = b.getExpressionInfo(first);
    const hi = b.getExpressionInfo(second);
    if (hi.id !== b.LocalGetId || lo.index !== hi.index || hi.index === maskLocal)
        return 0;
    if (lo.id === b.LocalSetId && lo.isTee && !seen.has(lo.index)) {
        const load = b.getExpressionInfo(lo.value);
        if (load.id !== b.LoadId || load.type !== b.v128 || load.isAtomic || !pureAddress(load.ptr))
            return 0;
    }
    else if (lo.id !== b.LocalGetId)
        return 0;
    seen.add(hi.index);
    return first;
}
export function fuseNarrowMasks(m, expr, func, extended = process.env["AS_SIMD_EXTENDED_NARROW_MASKS"] === "1", floats, floatPairs = false) {
    const narrow = b.getExpressionInfo(expr);
    const bits = narrow.op === b.NarrowSVecI16x8ToVecI8x16 ? 8 :
        narrow.op === b.NarrowSVecI32x4ToVecI16x8 ? 16 : 0;
    if (!bits)
        return expr;
    const extensions = bits === 8 ? {
        low: [b.ExtendLowSVecI8x16ToVecI16x8, b.ExtendLowUVecI8x16ToVecI16x8],
        high: [b.ExtendHighSVecI8x16ToVecI16x8, b.ExtendHighUVecI8x16ToVecI16x8],
    } : {
        low: [b.ExtendLowSVecI16x8ToVecI32x4, b.ExtendLowUVecI16x8ToVecI32x4],
        high: [b.ExtendHighSVecI16x8ToVecI32x4, b.ExtendHighUVecI16x8ToVecI32x4],
    };
    const seen = new Set();
    let reads;
    return mergeComparisonMasks(m, bits, narrow.left, narrow.right, extensions, (a, c, keepAssignment) => {
        const value = reuseHalf(a, c, seen);
        if (!value || !func || keepAssignment || b.getExpressionId(value) !== b.LocalSetId)
            return value;
        if (!reads) {
            reads = new LocalReadCounts(m);
            reads.scan(func);
        }
        const tee = b.getExpressionInfo(value);
        return reads.complete && reads.counts.get(tee.index) === 1 ? tee.value : value;
    }, extended, floats, floatPairs) || expr;
}
export function fuseWrappingNarrow(m, expr, func) {
    const narrow = b.getExpressionInfo(expr);
    let bits;
    const signed = narrow.op === b.NarrowSVecI32x4ToVecI16x8 ||
        narrow.op === b.NarrowSVecI16x8ToVecI8x16;
    if (narrow.op === b.NarrowUVecI32x4ToVecI16x8 || narrow.op === b.NarrowSVecI32x4ToVecI16x8)
        bits = 16;
    else if (narrow.op === b.NarrowUVecI16x8ToVecI8x16 || narrow.op === b.NarrowSVecI16x8ToVecI8x16)
        bits = 8;
    else
        return expr;
    const wideBits = bits === 8 ? 16 : 32;
    let maskTee;
    function untee(value) {
        const n = b.getExpressionInfo(value);
        return n.id === b.LocalSetId && n.isTee ? n : undefined;
    }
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
    let reads;
    function countReads() {
        if (!reads && func) {
            reads = new LocalReadCounts(m);
            reads.scan(func);
        }
        return reads;
    }
    const reuse = (first, second) => reuseHalf(first, second, seen, maskTee?.index);
    function rightShiftPair(a, c) {
        if ((a.op !== logicalShift && a.op !== arithmeticShift) || a.op !== c.op)
            return;
        const n = count(a.shift);
        if (n < 0 || n !== count(c.shift))
            return;
        const lo = b.getExpressionInfo(a.vec);
        const hi = b.getExpressionInfo(c.vec);
        if (lo.id !== b.UnaryId || hi.id !== b.UnaryId)
            return;
        const extension = lowExtends.indexOf(lo.op);
        if (extension < 0 || hi.op !== highExtends[extension])
            return;
        return { n, signedInput: extension === 0, lo: lo.value, hi: hi.value };
    }
    const first = b.getExpressionInfo(narrow.left);
    const second = b.getExpressionInfo(narrow.right);
    if (first.id === b.SIMDShiftId && second.id === b.SIMDShiftId) {
        const pair = rightShiftPair(first, second);
        if (pair) {
            const amount = narrowRightShift(bits, pair.n, pair.signedInput, first.op === arithmeticShift, signed);
            if (amount !== undefined) {
                let value = reuse(pair.lo, pair.hi);
                if (value) {
                    const tee = untee(value);
                    if (tee) {
                        const uses = countReads();
                        if (uses?.complete && uses.counts.get(tee.index) === 1)
                            value = tee.value;
                    }
                    if (amount === 0)
                        return value;
                    return (pair.signedInput ? small.shr_s : small.shr_u)(value, m.i32.const(amount));
                }
            }
        }
    }
    if (signed)
        return expr;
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
    if (integerSplat(m, untee(loMask)?.value ?? loMask, wideBits) !== mask)
        [left, loMask] = [loMask, left];
    maskTee = untee(loMask);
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
    function mergeRotate(lo, hi) {
        if (!func)
            return 0;
        const a = widenedRotate(lo, lowExtends[1]), c = a && widenedRotate(hi, highExtends[1]);
        if (!a || !c || a.distance !== c.distance || a.local === c.local || seen.has(a.local))
            return 0;
        const input = b.getExpressionInfo(a.input);
        if ((input.id !== b.LocalGetId && input.id !== b.LocalSetId) || input.index === a.local)
            return 0;
        const uses = countReads();
        const consumed = c.local === input.index ? 2 : 1;
        if (!uses?.complete || uses.counts.get(c.local) !== consumed || !reuse(a.input, c.input))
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
            const pair = rightShiftPair(a, c);
            if (!pair)
                return 0;
            const input = reuse(pair.lo, pair.hi);
            return input ? (pair.signedInput ? small.shr_s : small.shr_u)(input, m.i32.const(n)) : 0;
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
