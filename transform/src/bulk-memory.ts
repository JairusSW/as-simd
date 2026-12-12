import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { fillPattern, invariantPattern, patternFillMinimum, uniformByte } from "./pattern-fill.js";

function localIndex(expr: number): number | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.LocalGetId) return (info as b.LocalGetInfo).index;
  return undefined;
}

// An invariant base plus the induction scaled to the 16-byte record size.
function recordAddress(ptr: number, index: number): boolean {
  const n = b.getExpressionInfo(ptr) as b.BinaryInfo;
  if (n.id !== b.BinaryId) return false;
  const constant = (expr: number, value: number) => {
    const c = b.getExpressionInfo(expr) as b.ConstInfo;
    return c.id === b.ConstId && c.value === value;
  };
  if (n.op === b.AddInt32) {
    const base = localIndex(n.left);
    if (base !== undefined && base !== index) return scaled(n.right);
    const other = localIndex(n.right);
    return other !== undefined && other !== index && scaled(n.left);
  }
  return scaled(ptr);

  function scaled(expr: number): boolean {
    const op = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (op.id !== b.BinaryId) return false;
    if (op.op === b.ShlInt32)
      return localIndex(op.left) === index && constant(op.right, 4);
    return (
      op.op === b.MulInt32 &&
      ((localIndex(op.left) === index && constant(op.right, 16)) ||
        (constant(op.left, 16) && localIndex(op.right) === index))
    );
  }
}

/** Replace complete, in-bounds private-memory spans. The original iteration
 * order remains observable on a trapping span or an overlapping forward copy. */
export function bulkVectorMemory(
  m: b.Module,
  body: number[],
  strides: Map<number, number>,
  counter: number,
  originalLoop: number,
  range?: Pick<b.BinaryInfo, "op" | "left" | "right">,
  byteIndex = false,
  pattern?: { func?: number; saved: number },
): { expression: number; replacesLoop: boolean } | undefined {
  if (
    body.length !== 1 ||
    !(m.getFeatures() & b.Features.BulkMemory) ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)
  )
    return undefined;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.bytes !== 16 ||
    store.offset !== 0 ||
    m.getMemoryInfo().shared
  )
    return undefined;
  const get = (i: number) => m.local.get(i, b.i32);
  const induction = range && localIndex(range.left);
  const indexed =
    !!range &&
    induction !== undefined &&
    strides.size === 1 &&
    strides.get(induction) === 1 &&
    (range.op === b.LtSInt32 || range.op === b.LtUInt32);
  if (
    range &&
    !indexed &&
    (induction === undefined ||
      strides.get(induction) !== 16 ||
      (range.op !== b.LtUInt32 && range.op !== b.LeUInt32))
  )
    return undefined;
  const matches = (ptr: number) => {
    if (byteIndex) {
      if (localIndex(ptr) === induction) return true;
      const add = b.getExpressionInfo(ptr) as b.BinaryInfo;
      if (add.id !== b.BinaryId || add.op !== b.AddInt32) return false;
      const left = localIndex(add.left), right = localIndex(add.right);
      return left !== undefined && right !== undefined && left !== right &&
        (left === induction || right === induction);
    }
    return indexed
      ? recordAddress(ptr, induction!)
      : strides.get(localIndex(ptr) ?? -1) === 16;
  };
  if (!matches(store.ptr)) return undefined;
  const dst = () => m.copyExpression(store.ptr);
  const distance = () =>
    m.i32.sub(m.copyExpression(range!.right), get(induction!));
  // Leave the crossing iteration of a byte range to the original loop.
  const length = indexed
    ? () => m.i32.shl(distance(), m.i32.const(4))
    : range
      ? () => m.i32.and(distance(), m.i32.const(-16))
      : () => m.i32.shl(get(counter), m.i32.const(4));
  const memoryBytes = () =>
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const inBounds = (address: () => number) =>
    m.i64.le_u(
      m.i64.add(m.i64.extend_u(address()), m.i64.extend_u(length())),
      memoryBytes(),
    );
  const value = b.getExpressionInfo(store.value);
  let operation: number,
    patternFill = false,
    valid = inBounds(dst);
  if (value.id === b.LoadId) {
    const load = value as b.LoadInfo;
    const src = () => m.copyExpression(load.ptr);
    if (
      load.bytes !== 16 ||
      load.offset !== 0 ||
      !matches(load.ptr) ||
      (!indexed && !byteIndex &&
        strides.size !==
          (localIndex(load.ptr) === localIndex(store.ptr) ? 1 : 2))
    )
      return undefined;
    valid = m.i32.and(
      valid,
      m.i32.and(
        inBounds(src),
        m.i32.or(
          m.i32.le_u(dst(), src()),
          m.i32.ge_u(m.i32.sub(dst(), src()), length()),
        ),
      ),
    );
    operation = m.memory.copy(dst(), src(), length());
  } else {
    if (strides.size !== 1) return undefined;
    const writes = new Set([...strides.keys(), counter, pattern?.saved ?? -1]);
    const byte = uniformByte(m, store.value, writes);
    if (byte !== undefined) operation = m.memory.fill(dst(), byte, length());
    else if (pattern?.func && invariantPattern(store.value, writes)) {
      patternFill = true;
      const name = (b.getExpressionInfo(originalLoop) as b.LoopInfo).name;
      operation = fillPattern(m, pattern.func, name + "-pattern-fill", dst, length, store.value);
    } else return undefined;
  }
  // Advance the range induction last because the other updates use its old value.
  const pointers = [...strides.keys()].filter((i) => i !== induction);
  if (induction !== undefined) pointers.push(induction);
  const updates = indexed
    ? [m.local.set(induction!, m.copyExpression(range!.right))]
    : pointers.map((i) => m.local.set(i, m.i32.add(get(i), length())));
  if (!range) updates.push(m.local.set(counter, m.i32.const(0)));
  // A byte length of exactly 4 GiB cannot be passed to a memory32 bulk op.
  const minimum = patternFill ? patternFillMinimum : 1024;
  const eligible = indexed
    ? m.i32.and(
        (range!.op === b.LtSInt32 ? m.i32.lt_s : m.i32.lt_u)(
          get(induction!),
          m.copyExpression(range!.right),
        ),
        m.i32.and(
          m.i32.ge_u(distance(), m.i32.const(minimum / 16)),
          m.i32.le_u(distance(), m.i32.const(0x0fffffff)),
        ),
      )
    : range
      ? m.i32.and(
          m.i32.lt_u(get(induction!), m.copyExpression(range.right)),
          m.i32.ge_u(length(), m.i32.const(minimum)),
        )
      : m.i32.and(
          m.i32.ge_u(get(counter), m.i32.const(minimum / 16)),
          m.i32.le_u(get(counter), m.i32.const(0x0fffffff)),
        );
  const fast = m.block(null, [operation, ...updates]);
  // Small indexed loops already have a compact hot path. Delay the span
  // proofs until the size test passes and use the original loop on a miss.
  const replacesLoop =
    byteIndex || (indexed && process.env["AS_SIMD_INDEXED_BULK_UNROLL"] !== "1");
  const expression = replacesLoop
    ? m.if(m.if(eligible, valid, m.i32.const(0)), fast, originalLoop)
    : m.if(m.i32.and(eligible, valid), fast);
  return { expression, replacesLoop };
}


// For an unsigned remaining-byte guard, an initial index beyond the limit
// wraps the subtraction. Retain the original loop on that path.
export function bulkRemainingBytes(
  m: b.Module, expr: number, label: string, body: number, guard: b.BinaryInfo, patternFunc?: number,
): number | undefined {
  const distance = binary(guard.left, b.SubInt32);
  if (!distance || !constant(guard.right, 16)) return;
  const index = local(distance.right), limit = local(distance.left);
  if (index === undefined || limit === undefined || index === limit) return;
  const block = b.getExpressionInfo(body) as b.BlockInfo;
  if (block.id !== b.BlockId || block.children.length !== 3) return;
  const [store, advance, jump] = block.children;
  const update = b.getExpressionInfo(advance) as b.LocalSetInfo;
  const back = b.getExpressionInfo(jump) as b.BreakInfo;
  if (update.id !== b.LocalSetId || update.isTee || update.index !== index ||
      back.id !== b.BreakId || back.name !== label || back.condition || back.value) return;
  const add = binary(update.value, b.AddInt32);
  if (!add || local(add.left) !== index || !constant(add.right, 16)) return;
  const range = { op: b.LtUInt32, left: distance.right, right: distance.left };
  return bulkVectorMemory(m, [store], new Map([[index, 16]]), -1, expr, range, true,
    { func: patternFunc, saved: -1 })?.expression;
}
