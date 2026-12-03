import b from "assemblyscript/binaryen";

export function binary(x: number, op: number): b.BinaryInfo | undefined {
  const info = b.getExpressionInfo(x) as b.BinaryInfo;
  return info.id === b.BinaryId && info.op === op ? info : undefined;
}
export function constant(x: number, value: number): boolean {
  const info = b.getExpressionInfo(x) as b.ConstInfo;
  return info.id === b.ConstId && info.value === value;
}
export function local(x: number): number | undefined {
  const info = b.getExpressionInfo(x) as b.LocalGetInfo;
  return info.id === b.LocalGetId && info.type === b.i32
    ? info.index
    : undefined;
}
export function load(x: number, bytes: number): b.LoadInfo | undefined {
  const info = b.getExpressionInfo(x) as b.LoadInfo;
  return info.id === b.LoadId &&
    info.type === b.i32 &&
    info.bytes === bytes &&
    !info.isAtomic &&
    !info.isSigned &&
    !info.offset
    ? info
    : undefined;
}

/** Unsigned pointer loop with one-byte advancement and no exit value. */
export function byteLoop(expr: number) {
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (b.getExpressionId(loop.body) !== b.IfId) return;
  const guard = b.getExpressionInfo(loop.body) as b.IfInfo;
  const bound = binary(guard.condition, b.LtUInt32);
  if (guard.ifFalse || !bound || b.getExpressionId(guard.ifTrue) !== b.BlockId)
    return;
  const pointer = local(bound.left),
    end = local(bound.right);
  if (pointer === undefined || end === undefined || pointer === end) return;
  const { children } = b.getExpressionInfo(guard.ifTrue) as b.BlockInfo;
  if (children.length < 3 || children.length > 4) return;
  const next = b.getExpressionInfo(
    children[children.length - 2],
  ) as b.LocalSetInfo;
  const back = b.getExpressionInfo(
    children[children.length - 1],
  ) as b.BreakInfo;
  if (
    next.id !== b.LocalSetId ||
    next.isTee ||
    next.index !== pointer ||
    back.id !== b.BreakId ||
    back.name !== loop.name ||
    back.value ||
    back.condition
  )
    return;
  const add = binary(next.value, b.AddInt32);
  if (!add || local(add.left) !== pointer || !constant(add.right, 1)) return;
  return { loop, pointer, end, updates: children.slice(0, -2) };
}
