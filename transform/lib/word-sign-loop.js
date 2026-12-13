import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { countedSigns } from "./mask-count.js";
const raw = b;
export function signLoopSchedule(preferEnd = false) {
    const value = process.env["AS_SIMD_WORD_SIGN_LOOP"] ?? (preferEnd ? "end" : undefined);
    return value === "lanes" || value === "end" ? value : undefined;
}
const wordComparisons = new Set([
    b.EqVecI32x4, b.NeVecI32x4, b.LtSVecI32x4, b.LtUVecI32x4,
    b.LeSVecI32x4, b.LeUVecI32x4, b.GtSVecI32x4, b.GtUVecI32x4,
    b.GeSVecI32x4, b.GeUVecI32x4, b.EqVecF32x4, b.NeVecF32x4,
    b.LtVecF32x4, b.LeVecF32x4, b.GtVecF32x4, b.GeVecF32x4,
]);
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function advances(set, amount) {
    const add = binary(set.value, b.AddInt32);
    const sub = binary(set.value, b.SubInt32);
    return !!((add && local(add.left) === set.index && constant(add.right, amount)) ||
        (sub && local(sub.left) === set.index && constant(sub.right, -amount)));
}
function selectWords(total) {
    const words = [];
    let readsTotal = false;
    function collect(expr, depth) {
        if (depth > 4)
            return false;
        const value = countedSigns(expr, b.BitmaskVecI32x4);
        if (value && words.length < 4) {
            words.push(value);
            return true;
        }
        const sum = binary(expr, b.AddInt32);
        if (sum)
            return collect(sum.left, depth + 1) && collect(sum.right, depth + 1);
        if (readsTotal || local(expr) !== total.index)
            return false;
        readsTotal = true;
        return true;
    }
    return collect(total.value, 0) && readsTotal && words.length === 4 ? words : undefined;
}
function wordPredicate(expr, ptr, offset, total, count) {
    let loads = 0;
    function accepts(value) {
        const info = b.getExpressionInfo(value);
        switch (info.id) {
            case b.ConstId: return true;
            case b.LocalGetId: {
                const { index } = info;
                return index !== total && index !== count;
            }
            case b.LocalSetId: {
                const set = info;
                return set.isTee && set.type === b.v128 && accepts(set.value);
            }
            case b.LoadId: {
                const load = info;
                return ++loads === 1 && load.type === b.v128 && load.bytes === 16 &&
                    !load.isAtomic && local(load.ptr) === ptr && load.offset === offset;
            }
            case b.BinaryId: {
                const { left, right, op } = info;
                return wordComparisons.has(op) && accepts(left) && accepts(right);
            }
            case b.UnaryId: {
                const { op, value } = info;
                return (op === b.SplatVecI32x4 || op === b.SplatVecF32x4) && accepts(value);
            }
            case b.SelectId: {
                const { ifTrue, ifFalse, condition } = info;
                return accepts(ifTrue) && accepts(ifFalse) && accepts(condition);
            }
            default: return false;
        }
    }
    return accepts(expr) && loads === 1;
}
function signedMask(m, value) {
    const cmp = node(value, b.BinaryId);
    if (cmp && wordComparisons.has(cmp.op))
        return m.copyExpression(value);
    const select = node(value, b.SelectId);
    if (select)
        return m.select(m.copyExpression(select.condition), signedMask(m, select.ifTrue), signedMask(m, select.ifFalse));
    return m.i32x4.shr_s(m.copyExpression(value), m.i32.const(31));
}
export function foldWordSignLoop(m, func, expr, schedule) {
    const loop = node(expr, b.LoopId);
    if (!loop || loop.type !== b.none || !m.hasMemory() || m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory))
        return 0;
    const guard = node(loop.body, b.IfId);
    if (!guard || guard.ifFalse)
        return 0;
    const bound = binary(guard.condition, b.GeUInt32) ?? binary(guard.condition, b.GtUInt32);
    const count = bound && local(bound.left);
    if (!bound || count === undefined || !constant(bound.right, bound.op === b.GeUInt32 ? 4 : 3))
        return 0;
    const body = node(guard.ifTrue, b.BlockId);
    if (!body || body.children.length !== 4)
        return 0;
    const [update, next, decrement, again] = body.children;
    const total = node(update, b.LocalSetId);
    const cursor = node(next, b.LocalSetId);
    const remaining = node(decrement, b.LocalSetId);
    const back = node(again, b.BreakId);
    if (!total || !cursor || !remaining || total.isTee || cursor.isTee || remaining.isTee ||
        remaining.index !== count || total.index === count || cursor.index === count || cursor.index === total.index ||
        !advances(cursor, 64) || !advances(remaining, -4) || !back || back.name !== loop.name ||
        back.value || back.condition)
        return 0;
    const values = selectWords(total);
    if (!values)
        return 0;
    if (!values.every((value, i) => wordPredicate(value, cursor.index, i * 16, total.index, count)))
        return 0;
    const slots = values.map(() => raw._BinaryenFunctionAddVar(func, b.v128));
    const int = (value) => m.i32.const(value);
    const get = (index) => m.local.get(index, b.i32);
    const vector = (index) => m.local.get(index, b.v128);
    const accumulators = slots.map(slot => m.local.set(slot, m.i32x4.splat(int(0))));
    const updates = slots.map((slot, i) => {
        const value = values[i];
        const sum = b.getExpressionId(value) === b.LoadId
            ? m.i32x4.add(vector(slot), m.i32x4.shr_u(m.copyExpression(value), int(31)))
            : m.i32x4.sub(vector(slot), signedMask(m, value));
        return m.local.set(slot, sum);
    });
    const [a, c, d, e] = slots;
    const lane = (index) => m.i32x4.extract_lane(vector(a), index);
    const flush = [
        m.local.set(a, m.i32x4.add(m.i32x4.add(vector(a), vector(c)), m.i32x4.add(vector(d), vector(e)))),
        m.local.set(total.index, m.i32.add(get(total.index), m.i32.add(m.i32.add(lane(0), lane(1)), m.i32.add(lane(2), lane(3))))),
    ];
    const label = loop.name + "-as-simd-word-signs";
    if (schedule === "lanes") {
        const run = m.loop(label, m.block(null, [
            ...updates, m.copyExpression(next), m.copyExpression(decrement),
            m.br(label, m.copyExpression(guard.condition)),
        ]));
        return m.if(m.copyExpression(guard.condition), m.block(null, [...accumulators, run, ...flush]));
    }
    const stop = raw._BinaryenFunctionAddVar(func, b.i32);
    const end = m.i32.add(get(cursor.index), m.i32.shl(m.i32.and(get(count), int(-4)), int(4)));
    const run = m.loop(label, m.block(null, [
        ...updates, m.copyExpression(next), m.br(label, m.i32.ne(get(cursor.index), get(stop))),
    ]));
    const fits = m.i32.and(m.copyExpression(guard.condition), m.i32.lt_u(get(count), int(0x10000000)));
    const scan = m.block(null, [
        m.local.set(stop, end), ...accumulators, run, ...flush,
        m.local.set(count, m.i32.and(get(count), int(3))),
    ]);
    return m.if(fits, scan, expr);
}
