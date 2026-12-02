import b from "assemblyscript/binaryen";

function localIndex(expr: number): number | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.LocalGetId) return (info as b.LocalGetInfo).index;
  return undefined;
}

/** Replace complete, in-bounds private-memory spans. The original iteration
 * order remains observable on a trapping span or an overlapping forward copy. */
export function bulkVectorMemory(
  m: b.Module,
  body: number[],
  strides: Map<number, number>,
  counter: number,
  range?: b.BinaryInfo,
): number {
  if (
    (range && range.op !== b.LtUInt32 && range.op !== b.LeUInt32) ||
    body.length !== 1 ||
    !(m.getFeatures() & b.Features.BulkMemory) ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)
  )
    return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.bytes !== 16 ||
    store.offset !== 0 ||
    m.getMemoryInfo().shared
  )
    return 0;
  const dst = localIndex(store.ptr);
  if (dst === undefined || strides.get(dst) !== 16) return 0;
  const get = (i: number) => m.local.get(i, b.i32);
  const induction = range && localIndex(range.left);
  if (range && (induction === undefined || strides.get(induction) !== 16))
    return 0;
  // Process full vectors strictly before the bound. The original loop handles
  // the crossing iteration for unaligned or inclusive bounds.
  const length = range
    ? () =>
        m.i32.and(
          m.i32.sub(m.copyExpression(range.right), get(induction!)),
          m.i32.const(-16),
        )
    : () => m.i32.shl(get(counter), m.i32.const(4));
  const memoryBytes = () =>
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const inBounds = (i: number) =>
    m.i64.le_u(
      m.i64.add(m.i64.extend_u(get(i)), m.i64.extend_u(length())),
      memoryBytes(),
    );
  const value = b.getExpressionInfo(store.value);
  let operation: number,
    valid = inBounds(dst);
  if (value.id === b.LoadId) {
    const load = value as b.LoadInfo;
    const src = localIndex(load.ptr);
    if (
      load.bytes !== 16 ||
      load.offset !== 0 ||
      src === undefined ||
      strides.get(src) !== 16 ||
      strides.size !== (src === dst ? 1 : 2)
    )
      return 0;
    valid = m.i32.and(
      valid,
      m.i32.and(
        inBounds(src),
        m.i32.or(
          m.i32.le_u(get(dst), get(src)),
          m.i32.ge_u(m.i32.sub(get(dst), get(src)), length()),
        ),
      ),
    );
    operation = m.memory.copy(get(dst), get(src), length());
  } else {
    if (strides.size !== 1) return 0;
    let byte: number;
    if (value.id === b.ConstId) {
      const bytes = (value as b.ConstInfo).value;
      if (!Array.isArray(bytes) || !bytes.every((v) => v === bytes[0]))
        return 0;
      byte = m.i32.const(bytes[0]);
    } else if (
      value.id === b.UnaryId &&
      (value as b.UnaryInfo).op === b.SplatVecI8x16
    ) {
      const operand = (value as b.UnaryInfo).value;
      const source = localIndex(operand);
      if (
        source === dst ||
        (source === undefined && b.getExpressionId(operand) !== b.ConstId)
      )
        return 0;
      byte = m.copyExpression(operand);
    } else return 0;
    operation = m.memory.fill(get(dst), byte, length());
  }
  // Advance the range induction last because the other updates use its old value.
  const pointers = [...strides.keys()].filter((i) => i !== induction);
  if (induction !== undefined) pointers.push(induction);
  const updates = pointers.map((i) =>
    m.local.set(i, m.i32.add(get(i), length())),
  );
  if (!range) updates.push(m.local.set(counter, m.i32.const(0)));
  // A byte length of exactly 4 GiB cannot be passed to a memory32 bulk op.
  const eligible = range
    ? m.i32.and(
        m.i32.lt_u(get(induction!), m.copyExpression(range.right)),
        m.i32.ge_u(length(), m.i32.const(1024)),
      )
    : m.i32.and(
        m.i32.ge_u(get(counter), m.i32.const(64)),
        m.i32.le_u(get(counter), m.i32.const(0x0fffffff)),
      );
  return m.if(
    m.i32.and(eligible, valid),
    m.block(null, [operation, ...updates]),
  );
}
