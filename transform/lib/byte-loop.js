import b from "assemblyscript/binaryen";
export function binary(x, op) {
    if (b.getExpressionId(x) !== b.BinaryId)
        return undefined;
    const info = b.getExpressionInfo(x);
    return info.op === op ? info : undefined;
}
export function constant(x, value) {
    if (b.getExpressionId(x) !== b.ConstId)
        return false;
    const info = b.getExpressionInfo(x);
    return info.value === value;
}
export function local(x) {
    if (b.getExpressionId(x) !== b.LocalGetId)
        return undefined;
    const info = b.getExpressionInfo(x);
    return info.type === b.i32
        ? info.index
        : undefined;
}
export function load(x, bytes) {
    if (b.getExpressionId(x) !== b.LoadId)
        return undefined;
    const info = b.getExpressionInfo(x);
    return info.type === b.i32 &&
        info.bytes === bytes &&
        !info.isAtomic &&
        !info.isSigned &&
        !info.offset
        ? info
        : undefined;
}
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
export function decrementingCounter(header, guard) {
    if (header.children.length !== 2 || guard.ifFalse)
        return;
    const counter = as(header.children[0], b.LocalSetId);
    if (!counter || counter.isTee)
        return;
    const dec = binary(counter.value, b.SubInt32);
    if (!dec || !constant(dec.right, 1))
        return;
    const saved = as(dec.left, b.LocalSetId);
    if (!saved?.isTee || saved.index === counter.index ||
        local(saved.value) !== counter.index || local(guard.condition) !== saved.index)
        return;
    return { counter: counter.index, saved: saved.index };
}
export function countedLoop(init, expr, allowReversed = false) {
    const zero = as(init, b.LocalSetId);
    const loop = as(expr, b.LoopId);
    if (!zero || zero.isTee || !constant(zero.value, 0) || !loop)
        return;
    const index = zero.index;
    const guard = as(loop.body, b.IfId);
    if (!guard || guard.ifFalse)
        return;
    const less = binary(guard.condition, b.LtUInt32);
    const greater = allowReversed ? binary(guard.condition, b.GtUInt32) : undefined;
    const bound = less ?? greater;
    if (!bound || local(less ? bound.left : bound.right) !== index)
        return;
    const blocks = local(less ? bound.right : bound.left);
    if (blocks === undefined)
        return;
    const body = as(guard.ifTrue, b.BlockId);
    if (body?.children.length !== 3)
        return;
    const [write, increment, jump] = body.children;
    const next = as(increment, b.LocalSetId);
    const add = next && binary(next.value, b.AddInt32);
    const back = as(jump, b.BreakId);
    if (!next || next.isTee || next.index !== index || !add || local(add.left) !== index ||
        !constant(add.right, 1) || back?.name !== loop.name || back.value || back.condition)
        return;
    return { label: loop.name, blocks, index, write };
}
export function byteLoop(expr) {
    const loop = b.getExpressionInfo(expr);
    if (b.getExpressionId(loop.body) !== b.IfId)
        return;
    const guard = b.getExpressionInfo(loop.body);
    const bound = binary(guard.condition, b.LtUInt32);
    if (guard.ifFalse || !bound || b.getExpressionId(guard.ifTrue) !== b.BlockId)
        return;
    const pointer = local(bound.left), end = local(bound.right);
    if (pointer === undefined || end === undefined || pointer === end)
        return;
    const { children } = b.getExpressionInfo(guard.ifTrue);
    if (children.length < 3 || children.length > 4)
        return;
    if (b.getExpressionId(children[children.length - 2]) !== b.LocalSetId ||
        b.getExpressionId(children[children.length - 1]) !== b.BreakId)
        return;
    const next = b.getExpressionInfo(children[children.length - 2]);
    const back = b.getExpressionInfo(children[children.length - 1]);
    if (next.isTee ||
        next.index !== pointer ||
        back.name !== loop.name ||
        back.value ||
        back.condition)
        return;
    const add = binary(next.value, b.AddInt32);
    if (!add || local(add.left) !== pointer || !constant(add.right, 1))
        return;
    return { loop, pointer, end, updates: children.slice(0, -2) };
}
