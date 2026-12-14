import { simdTarget } from "./target.js";
import { local } from "./byte-loop.js";
import b from "assemblyscript/binaryen";
function independent(expr, sum) {
    const info = () => b.getExpressionInfo(expr);
    switch (b.getExpressionId(expr)) {
        case b.ConstId:
        case b.GlobalGetId:
            return true;
        case b.LocalGetId:
            return info().index !== sum;
        case b.LocalSetId: {
            const s = info();
            return s.index !== sum && independent(s.value, sum);
        }
        case b.UnaryId:
            return independent(info().value, sum);
        case b.BinaryId: {
            const pair = info();
            return independent(pair.left, sum) && independent(pair.right, sum);
        }
        case b.LoadId:
            return independent(info().ptr, sum);
        case b.SIMDExtractId:
            return independent(info().vec, sum);
        case b.StoreId: {
            const store = info();
            return independent(store.ptr, sum) && independent(store.value, sum);
        }
        case b.SIMDLoadId:
            return independent(info().ptr, sum);
        case b.SIMDShiftId: {
            const op = info();
            return independent(op.vec, sum) && independent(op.shift, sum);
        }
        default:
            return false;
    }
}
const laneCounts = new Map([
    [b.ExtractLaneSVecI8x16, 16],
    [b.ExtractLaneUVecI8x16, 16],
    [b.ExtractLaneSVecI16x8, 8],
    [b.ExtractLaneUVecI16x8, 8],
    [b.ExtractLaneVecI32x4, 4],
    [b.ExtractLaneVecI64x2, 2],
]);
const reductions = new Map([
    [b.AddInt32, "add"],
    [b.AddInt64, "add"],
    [b.XorInt32, "xor"],
    [b.XorInt64, "xor"],
    [b.OrInt32, "or"],
    [b.OrInt64, "or"],
    [b.AndInt32, "and"],
    [b.AndInt64, "and"],
]);
export function extractedTerm(x) {
    let width = 0, signed = false;
    if (b.getExpressionId(x) === b.BinaryId) {
        const pair = b.getExpressionInfo(x);
        if (pair.op !== b.AndInt32 || b.getExpressionId(pair.right) !== b.ConstId)
            return;
        const mask = b.getExpressionInfo(pair.right).value;
        width = mask === 255 ? 8 : mask === 65535 ? 16 : 0;
        if (!width)
            return;
        x = pair.left;
    }
    else if (b.getExpressionId(x) === b.UnaryId) {
        const unary = b.getExpressionInfo(x);
        width =
            unary.op === b.ExtendS8Int32 ? 8 : unary.op === b.ExtendS16Int32 ? 16 : 0;
        if (!width)
            return;
        x = unary.value;
        signed = true;
    }
    if (b.getExpressionId(x) !== b.SIMDExtractId)
        return;
    const lane = b.getExpressionInfo(x);
    if (!width)
        return { lane, op: lane.op };
    if (laneCounts.get(lane.op) !== 128 / width)
        return;
    const op = width === 8
        ? signed
            ? b.ExtractLaneSVecI8x16
            : b.ExtractLaneUVecI8x16
        : signed
            ? b.ExtractLaneSVecI16x8
            : b.ExtractLaneUVecI16x8;
    return { lane, op };
}
function extractedLanes(expr, sum, operator, wide) {
    const terms = [];
    let readsSum = false;
    const collect = (x) => {
        if (b.getExpressionId(x) === b.BinaryId) {
            const n = b.getExpressionInfo(x);
            if (n.op === operator && !(operator === b.AndInt32 && extractedTerm(x)))
                return collect(n.left) && collect(n.right);
        }
        if (b.getExpressionId(x) === b.LocalGetId &&
            b.getExpressionInfo(x).index === sum) {
            if (readsSum)
                return false;
            readsSum = true;
            return true;
        }
        terms.push(x);
        return terms.length <= 16;
    };
    if (!collect(expr) || !readsSum || !terms.length)
        return;
    let op;
    let lanes = 0, input = 0, saved = -1;
    for (const x of terms) {
        const term = extractedTerm(x);
        if (!term)
            return;
        const { lane } = term;
        if (op === undefined)
            op = term.op;
        if (term.op !== op || laneCounts.get(op) !== terms.length)
            return;
        if ((op === b.ExtractLaneVecI64x2) !== wide)
            return;
        lanes |= 1 << lane.index;
        if (![b.LocalGetId, b.LocalSetId].includes(b.getExpressionId(lane.vec)))
            return;
        const v = b.getExpressionInfo(lane.vec);
        if (!input) {
            if (v.id !== b.LocalGetId && !(v.id === b.LocalSetId && v.isTee))
                return;
            input = lane.vec;
            saved = v.index;
        }
        else if (v.id !== b.LocalGetId || v.index !== saved)
            return;
    }
    if (op !== undefined &&
        lanes === (1 << terms.length) - 1 &&
        independent(input, sum))
        return { input, op };
    return undefined;
}
function matchUpdate(expr, counter, saved) {
    if (b.getExpressionId(expr) !== b.LocalSetId)
        return;
    const set = b.getExpressionInfo(expr);
    if (set.isTee || set.index === counter || set.index === saved)
        return;
    if (b.getExpressionId(set.value) !== b.BinaryId)
        return;
    const value = b.getExpressionInfo(set.value);
    const reduction = reductions.get(value.op);
    if (!reduction)
        return;
    if (reduction !== "add" && process.env["AS_SIMD_BITWISE_REDUCTIONS"] === "0")
        return;
    const wide = value.type === b.i64;
    const sum = set.index;
    const source = extractedLanes(set.value, sum, value.op, wide);
    if (source)
        return { sum, source, wide, reduction };
    return undefined;
}
function widenedByteArithmetic(input) {
    if (b.getExpressionId(input) === b.LocalSetId)
        input = b.getExpressionInfo(input).value;
    for (const op of [
        b.ExtAddPairwiseUVecI16x8ToI32x4,
        b.ExtAddPairwiseUVecI8x16ToI16x8,
    ]) {
        if (b.getExpressionId(input) !== b.UnaryId)
            return false;
        const unary = b.getExpressionInfo(input);
        if (unary.op !== op)
            return false;
        input = unary.value;
    }
    return b.getExpressionId(input) === b.BinaryId;
}
function readThroughVectorTees(expr) {
    while (b.getExpressionId(expr) === b.LocalSetId) {
        const saved = b.getExpressionInfo(expr);
        if (!saved.isTee || saved.type !== b.v128)
            break;
        expr = saved.value;
    }
    return expr;
}
function unsignedByteInput(input) {
    for (const op of [b.ExtAddPairwiseUVecI16x8ToI32x4, b.ExtAddPairwiseUVecI8x16ToI16x8]) {
        input = readThroughVectorTees(input);
        if (b.getExpressionId(input) !== b.UnaryId)
            return;
        const widen = b.getExpressionInfo(input);
        if (widen.op !== op)
            return;
        input = widen.value;
    }
    return readThroughVectorTees(input);
}
function pairedHalfwordDot(input) {
    const add = b.getExpressionInfo(readThroughVectorTees(input));
    return add.id === b.BinaryId && add.op === b.AddVecI32x4 && [add.left, add.right].every(expr => {
        const dot = b.getExpressionInfo(readThroughVectorTees(expr));
        return dot.id === b.BinaryId && dot.op === b.DotSVecI16x8ToVecI32x4;
    });
}
function unsignedByteSource(input) {
    input = unsignedByteInput(input) ?? 0;
    if (input && b.getExpressionId(input) === b.LocalGetId && b.getExpressionType(input) === b.v128)
        return b.getExpressionInfo(input).index;
    return undefined;
}
function savedVectorLoad(body, end, vector) {
    let saved;
    let at = 0;
    function visit(expr) {
        const node = b.getExpressionInfo(expr);
        switch (node.id) {
            case b.ConstId:
            case b.LocalGetId:
            case b.GlobalGetId:
                return;
            case b.UnaryId:
                visit(node.value);
                return;
            case b.BinaryId: {
                const pair = node;
                visit(pair.left);
                visit(pair.right);
                return;
            }
            case b.SIMDExtractId:
                visit(node.vec);
                return;
            case b.LoadId:
                visit(node.ptr);
                return;
            case b.LocalSetId: {
                const set = node;
                visit(set.value);
                if (set.index === saved?.ptr)
                    saved = undefined;
                if (set.index !== vector)
                    return;
                saved = undefined;
                if (b.getExpressionId(set.value) !== b.LoadId)
                    return;
                const load = b.getExpressionInfo(set.value);
                const ptr = local(load.ptr), offset = load.offset >>> 0;
                if (ptr !== undefined && load.type === b.v128 && load.bytes === 16 && !load.isAtomic && offset <= 0xfffffff7)
                    saved = { ptr, offset, at };
                return;
            }
            default:
                saved = undefined;
        }
    }
    for (; at < end; ++at)
        visit(body[at]);
    return saved;
}
function packedLoadSum(m, func, ptr, offset) {
    const raw = b;
    const l = m.i64;
    const word = (displacement) => {
        const slot = raw._BinaryenFunctionAddVar(func, b.i64);
        const load = l.load(offset + displacement, 1, m.local.get(ptr, b.i32));
        const mask = () => l.const(0x00ff00ff00ff00ffn);
        return l.add(l.and(m.local.tee(slot, load, b.i64), mask()), l.and(l.shr_u(m.local.get(slot, b.i64), l.const(8)), mask()));
    };
    return l.add(word(0), word(8));
}
export function sumPackedByteLanes(m, packed) {
    const l = m.i64;
    return m.i32.wrap(l.shr_u(l.mul(packed, l.const(0x0001000100010001n)), l.const(48)));
}
export function deferHorizontalSum(m, func, schedule, work, guard, body, counter, saved, mixedByteSum) {
    if (body.length > 64)
        return 0;
    const updates = body.flatMap((expr, index) => {
        const update = matchUpdate(expr, counter, saved);
        if (!update ||
            !independent(guard, update.sum) ||
            !body.every((x, i) => i === index || independent(x, update.sum)))
            return [];
        return [{ ...update, index }];
    });
    if (!updates.length)
        return 0;
    if (process.env["AS_SIMD_HORIZONTAL_SUM"] !== "1" && simdTarget() !== "x64") {
        if (updates.some((u) => u.wide && u.reduction === "add"))
            return 0;
        if (updates.length === 1 &&
            updates[0].reduction === "add" &&
            process.env["AS_SIMD_ENGINE"] !== "jsc" &&
            widenedByteArithmetic(updates[0].source.input))
            return 0;
    }
    const raw = b;
    const automatic = mixedByteSum === "auto" && updates.length === 3 &&
        updates.every(update => update.reduction === "add" && update.source.op === b.ExtractLaneVecI32x4) &&
        updates.filter(update => unsignedByteInput(update.source.input) !== undefined).length === 2 &&
        updates.some(update => pairedHalfwordDot(update.source.input));
    const mixed = mixedByteSum && (mixedByteSum !== "auto" || automatic) &&
        updates.length > 1 && m.hasMemory() && !m.getMemoryInfo().shared &&
        !(m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ? updates.flatMap(update => {
        if (update.reduction !== "add" || update.source.op !== b.ExtractLaneVecI32x4)
            return [];
        const vector = unsignedByteSource(update.source.input);
        const load = vector === undefined ? undefined : savedVectorLoad(body, update.index, vector);
        return load ? [{ index: update.index, ...load }] : [];
    }) : [];
    const init = [], flush = [];
    let early;
    let batch;
    for (const { index, sum, source, wide, reduction } of updates) {
        if (mixed.length === 1 && mixed[0].index === index) {
            const { ptr, offset, at } = mixed[0];
            const packed = packedLoadSum(m, func, ptr, offset);
            const total = sumPackedByteLanes(m, packed);
            if (mixedByteSum === "early" && at + 1 < index && b.getExpressionId(source.input) === b.LocalSetId) {
                early = { index: at + 1, value: m.local.set(sum, m.i32.add(m.local.get(sum, b.i32), total)) };
                const tee = b.getExpressionInfo(source.input);
                raw._BinaryenBlockSetChildAt(work, index, m.local.set(tee.index, tee.value));
                continue;
            }
            const keep = m.i32.and(m.i32x4.extract_lane(source.input, 0), m.i32.const(0));
            const increment = m.i32.add(keep, total);
            const statement = m.local.set(sum, m.i32.add(m.local.get(sum, b.i32), increment));
            raw._BinaryenBlockSetChildAt(work, index, statement);
            if (mixedByteSum === "batch")
                batch = { statement, effects: m.drop(m.copyExpression(source.input)), packed, sum };
            continue;
        }
        const acc = raw._BinaryenFunctionAddVar(func, b.v128);
        const read = () => m.local.get(acc, b.v128);
        let input = source.input;
        const signed = source.op === b.ExtractLaneSVecI8x16 ||
            source.op === b.ExtractLaneSVecI16x8;
        const count = laneCounts.get(source.op);
        if (reduction === "add" && count === 16)
            input = signed
                ? m.i16x8.extadd_pairwise_i8x16_s(input)
                : m.i16x8.extadd_pairwise_i8x16_u(input);
        if (reduction === "add" && count >= 8)
            input = signed
                ? m.i32x4.extadd_pairwise_i16x8_s(input)
                : m.i32x4.extadd_pairwise_i16x8_u(input);
        const vectors = wide ? m.i64x2 : m.i32x4;
        let update = m.local.set(acc, reduction === "add"
            ? vectors.add(read(), input)
            : m.v128[reduction](read(), input));
        let visited;
        if (reduction === "and" && count >= 8 && !signed) {
            visited = raw._BinaryenFunctionAddVar(func, b.i32);
            if (counter >= 0 && process.env["AS_SIMD_NARROW_ENTRY_COUNT"] !== "0") {
                init.push(m.local.set(visited, m.local.get(counter, b.i32)));
            }
            else {
                init.push(m.local.set(visited, m.i32.const(0)));
                update = m.block(null, [update, m.local.set(visited, m.i32.const(1))]);
            }
        }
        raw._BinaryenBlockSetChildAt(work, index, update);
        const lane = (i) => vectors.extract_lane(read(), i);
        const combine = (wide ? m.i64 : m.i32)[reduction];
        const low = combine(lane(0), lane(1));
        let total = wide ? low : combine(low, combine(lane(2), lane(3)));
        if (reduction !== "add" && count >= 8) {
            const word = raw._BinaryenFunctionAddVar(func, b.i32);
            const width = 128 / count;
            for (let shift = 16; shift >= width; shift /= 2) {
                total = combine(m.local.tee(word, total, b.i32), m.i32.shr_u(m.local.get(word, b.i32), m.i32.const(shift)));
            }
            const padding = () => m.i32.const(32 - width);
            total = signed
                ? m.i32.shr_s(m.i32.shl(total, padding()), padding())
                : m.i32.and(total, m.i32.const((1 << width) - 1));
        }
        if (visited !== undefined)
            total = m.select(m.local.get(visited, b.i32), total, m.i32.const(-1));
        init.push(m.local.set(acc, m.i32x4.splat(m.i32.const(reduction === "and" ? -1 : 0))));
        flush.push(m.local.set(sum, combine(m.local.get(sum, wide ? b.i64 : b.i32), total)));
    }
    if (early)
        raw._BinaryenBlockInsertChildAt(work, early.index, early.value);
    return m.block(null, [...init, schedule(batch), ...flush]);
}
