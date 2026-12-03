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
