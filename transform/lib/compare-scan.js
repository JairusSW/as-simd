import b from "assemblyscript/binaryen";
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const local = (expr) => as(expr, b.LocalGetId)?.index;
const masks = new Map([
    [b.BitmaskVecI8x16, 8], [b.BitmaskVecI16x8, 16], [b.BitmaskVecI32x4, 32], [b.BitmaskVecI64x2, 64],
    [b.AnyTrueVec128, 0],
]);
const comparisons = new Map([
    [b.NeVecI8x16, 8], [b.NeVecI16x8, 16], [b.NeVecI32x4, 32], [b.NeVecI64x2, 64],
    [b.XorVec128, 0],
]);
export function groupCompareScan(m, expr, mixed) {
    const loop = as(expr, b.LoopId);
    if (!loop || loop.type !== b.none)
        return expr;
    const guard = as(loop.body, b.IfId);
    const condition = guard && as(guard.condition, b.BinaryId);
    if (!condition || guard.ifFalse || condition.op !== b.LtUInt32)
        return expr;
    const cursorIndex = local(condition.left), endIndex = local(condition.right);
    if (cursorIndex === undefined || endIndex === undefined || cursorIndex === endIndex)
        return expr;
    const cursor = cursorIndex, end = endIndex;
    const work = as(guard.ifTrue, b.BlockId);
    if (!work || work.children.length < 3 || work.children.length > 4)
        return expr;
    const [check, ...tail] = work.children;
    const retry = as(tail.pop(), b.BreakId);
    const hit = as(check, b.IfId);
    if (!retry || retry.name !== loop.name || retry.condition || retry.value || !hit || hit.ifFalse ||
        !as(hit.ifTrue, b.ReturnId))
        return expr;
    const advanced = new Set();
    for (const step of tail) {
        const set = as(step, b.LocalSetId);
        const add = set && as(set.value, b.BinaryId);
        if (!set || set.isTee || set.index === end || advanced.has(set.index) ||
            !add || add.op !== b.AddInt32 || local(add.left) !== set.index ||
            as(add.right, b.ConstId)?.value !== 16)
            return expr;
        advanced.add(set.index);
    }
    if (!advanced.has(cursor))
        return expr;
    const saved = as(hit.condition, b.LocalSetId);
    if (saved && (!saved.isTee || advanced.has(saved.index) || saved.index === end))
        return expr;
    const mask = as(saved?.value ?? hit.condition, b.UnaryId);
    const pred = mask && as(mask.value, b.BinaryId);
    if (!mask || !pred)
        return expr;
    const maskWidth = masks.get(mask.op), compareWidth = comparisons.get(pred.op);
    if (maskWidth === undefined || compareWidth === undefined || maskWidth > compareWidth)
        return expr;
    const get = (i) => m.local.get(i, b.i32);
    const extended = (i) => m.i64.extend_u(get(i));
    const advanceBy = (i, bytes) => m.local.set(i, m.i32.add(get(i), m.i32.const(bytes)));
    const span = 64;
    function address(loadExpr) {
        const load = as(loadExpr, b.LoadId);
        if (!load || load.type !== b.v128 || load.bytes !== 16 || load.isAtomic)
            return;
        const at = load.offset >>> 0;
        if (at > 0xffffffff - span)
            return;
        const direct = local(load.ptr);
        if (direct !== undefined && advanced.has(direct)) {
            const distance = m.i64.sub(extended(end), extended(cursor));
            const bound = direct === cursor ? extended(end) : m.i64.add(extended(direct), distance);
            return { load, at, bound, direct };
        }
        if (advanced.size !== 1)
            return;
        const add = as(load.ptr, b.BinaryId);
        if (!add || add.op !== b.AddInt32)
            return;
        const a = local(add.left), c = local(add.right);
        const base = a === cursor ? c : c === cursor ? a : undefined;
        if (base === undefined || advanced.has(base) || base === saved?.index)
            return;
        return { load, at, bound: m.i64.add(extended(end), extended(base)), direct };
    }
    const left = address(pred.left), right = address(pred.right);
    if (!left || !right || (advanced.size > 1 && left.direct === right.direct))
        return expr;
    if (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) || m.getMemoryInfo().shared)
        return expr;
    const vector = ({ load, at }, offset) => m.v128.load(at + offset, load.align, m.copyExpression(load.ptr));
    const word = ({ load, at }, offset) => m.i64.load(at + offset, Math.min(load.align, 8), m.copyExpression(load.ptr));
    const xorVector = (offset) => m.v128.xor(vector(left, offset), vector(right, offset));
    const xorWord = (offset) => m.i64.xor(word(left, offset), word(right, offset));
    const low = m.v128.or(xorVector(0), xorVector(16));
    const clean = mixed
        ? m.i32.eqz(m.i32.or(m.v128.any_true(low), m.i64.ne(m.i64.or(m.i64.or(xorWord(32), xorWord(40)), m.i64.or(xorWord(48), xorWord(56))), m.i64.const(0))))
        : m.i32.eqz(m.v128.any_true(m.v128.or(low, m.v128.or(xorVector(32), xorVector(48)))));
    const fits = (stream) => m.i64.le_u(m.i64.add(stream.bound, m.i64.const(stream.at)), m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)));
    const enough = (size) => m.i32.le_u(get(cursor), m.i32.sub(get(end), m.i32.const(size)));
    const entrySize = span + 16;
    const range = m.i32.and(m.i32.ge_u(get(end), m.i32.const(entrySize)), enough(entrySize));
    const first = [m.copyExpression(check), ...tail.map(step => m.copyExpression(step))];
    const label = loop.name + "-as-simd-compare";
    const updates = [...advanced].map(index => advanceBy(index, span));
    if (saved)
        updates.push(m.local.set(saved.index, m.i32.const(0)));
    const run = m.if(m.i32.and(fits(left), fits(right)), m.loop(label, m.if(enough(span), m.if(clean, m.block(null, [...updates, m.br(label)])))));
    return m.block(null, [m.if(range, m.block(null, [...first, run])), expr]);
}
