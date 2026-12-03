import b from "assemblyscript/binaryen";

function binary(x: number, op: number): b.BinaryInfo | undefined {
  const info = b.getExpressionInfo(x) as b.BinaryInfo;
  return info.id === b.BinaryId && info.op === op ? info : undefined;
}
function constant(x: number, value: number): boolean {
  const info = b.getExpressionInfo(x) as b.ConstInfo;
  return info.id === b.ConstId && info.value === value;
}
function local(x: number): number | undefined {
  const info = b.getExpressionInfo(x) as b.LocalGetInfo;
  return info.id === b.LocalGetId && info.type === b.i32
    ? info.index
    : undefined;
}
function load(x: number, bytes: number): b.LoadInfo | undefined {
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
function transition(x: number, state: number, pointer: number) {
  const xor = binary(x, b.XorInt32);
  if (!xor) return;
  // (crc << 8) ^ table[((crc >>> 8) ^ inputByte) & 255]
  for (const [shift, lookup] of [
    [xor.left, xor.right],
    [xor.right, xor.left],
  ]) {
    const shifted = binary(shift, b.ShlInt32),
      tableLoad = load(lookup, 2);
    if (
      !shifted ||
      local(shifted.left) !== state ||
      !constant(shifted.right, 8) ||
      !tableLoad
    )
      continue;
    const addr = binary(tableLoad.ptr, b.AddInt32);
    if (!addr) continue;
    for (const [base, offset] of [
      [addr.left, addr.right],
      [addr.right, addr.left],
    ]) {
      const baseLocal = local(base);
      if (baseLocal === undefined) {
        if (![b.ConstId, b.GlobalGetId].includes(b.getExpressionId(base)))
          continue;
      } else if (baseLocal === state || baseLocal === pointer) continue;
      const times = binary(offset, b.MulInt32),
        shl = binary(offset, b.ShlInt32);
      const index =
        times && constant(times.left, 2)
          ? times.right
          : times && constant(times.right, 2)
            ? times.left
            : shl && constant(shl.right, 1)
              ? shl.left
              : 0;
      const mask = index && binary(index, b.AndInt32);
      if (!mask || !constant(mask.right, 255)) continue;
      const key = binary(mask.left, b.XorInt32);
      if (!key) continue;
      for (const [hi, byte] of [
        [key.left, key.right],
        [key.right, key.left],
      ]) {
        const shr = binary(hi, b.ShrUInt32),
          input = load(byte, 1);
        if (
          shr &&
          local(shr.left) === state &&
          constant(shr.right, 8) &&
          input &&
          local(input.ptr) === pointer
        )
          return base;
      }
    }
  }
  return undefined;
}

const tableBytes: number[] = [];
for (let value = 0; value < 256; value++) {
  let crc = value << 8;
  for (let bit = 0; bit < 8; bit++)
    crc = ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 65535;
  tableBytes.push(crc & 255, crc >>> 8);
}

// A mutable lookup table remains authoritative. Validate its contents for each
// invocation. An out-of-range table, unusual polynomial or short input takes
// the original byte loop. No private data segment or writable scratch is needed.
export function foldCrc16(m: b.Module, func: number, expr: number): number {
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (b.getExpressionId(loop.body) !== b.IfId) return expr;
  const guard = b.getExpressionInfo(loop.body) as b.IfInfo;
  const bound = binary(guard.condition, b.LtUInt32);
  if (guard.ifFalse || !bound || b.getExpressionId(guard.ifTrue) !== b.BlockId)
    return expr;
  const pointer = local(bound.left),
    end = local(bound.right);
  if (pointer === undefined || end === undefined) return expr;
  const body = b.getExpressionInfo(guard.ifTrue) as b.BlockInfo;
  if (body.children.length !== 3) return expr;
  const [set, next, back] = body.children.map((x) => b.getExpressionInfo(x));
  if (
    set.id !== b.LocalSetId ||
    next.id !== b.LocalSetId ||
    back.id !== b.BreakId
  )
    return expr;
  const update = set as b.LocalSetInfo,
    increment = next as b.LocalSetInfo,
    jump = back as b.BreakInfo;
  const state = update.index,
    add = binary(increment.value, b.AddInt32);
  if (
    update.isTee ||
    increment.isTee ||
    increment.index !== pointer ||
    !add ||
    local(add.left) !== pointer ||
    !constant(add.right, 1) ||
    jump.value ||
    jump.condition ||
    jump.name !== loop.name ||
    new Set([state, pointer, end]).size !== 3
  )
    return expr;
  const table = transition(update.value, state, pointer);
  if (
    !table ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)
  )
    return expr;

  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const residue = slot(b.i32),
    parity = slot(b.i64),
    word = slot(b.i64);
  const pair = slot(b.v128),
    v = slot(b.i32),
    tmp = slot(b.i64);
  const { i32, i64 } = m,
    c = i32.const,
    k = i64.const;
  const g = (n: number) => m.local.get(n, b.i32),
    w = (n: number) => m.local.get(n, b.i64);
  const put = (n: number, x: number) => m.local.set(n, x);
  const tablePtr = () => m.copyExpression(table);
  const size = () => i64.shl(i64.extend_u(m.memory.size()), k(16));
  const remaining = () => i32.sub(g(end), g(pointer));
  const range = i32.and(
    i32.lt_u(g(pointer), g(end)),
    i32.ge_u(remaining(), c(512)),
  );
  const safe = i32.and(
    i64.le_u(i64.extend_u(g(end)), size()),
    i64.le_u(i64.add(i64.extend_u(tablePtr()), k(512)), size()),
  );
  let difference = m.v128.const(Array(16).fill(0));
  for (let i = 0; i < 512; i += 16)
    difference = m.v128.or(
      difference,
      m.v128.xor(
        m.v128.load(i, 1, tablePtr()),
        m.v128.const(tableBytes.slice(i, i + 16)),
      ),
    );
  const matches = i32.eqz(m.v128.any_true(difference));
  // Reduce modulo x^15+x+1 by replacing x^15 with x+1.
  const fold15 = (x: number) =>
    i32.xor(
      i32.and(m.local.tee(v, x, b.i32), c(0x7fff)),
      i32.xor(i32.shr_u(g(v), c(15)), i32.shl(i32.shr_u(g(v), c(15)), c(1))),
    );
  const group: number[] = [
    put(
      pair,
      m.i8x16.shuffle(
        m.v128.load(0, 1, g(pointer)),
        m.v128.const(Array(16).fill(0)),
        [7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8],
      ),
    ),
  ];
  for (const lane of [0, 1]) {
    group.push(
      put(word, m.i64x2.extract_lane(m.local.get(pair, b.v128), lane)),
      put(parity, i64.xor(w(parity), w(word))),
    );
    const hi = () => i64.shr_u(w(word), k(60));
    group.push(
      put(
        tmp,
        i64.xor(
          i64.and(w(word), i64.const(0x0fffffffffffffffn)),
          i64.xor(hi(), i64.shl(hi(), k(4))),
        ),
      ),
    );
    const mid = () => i32.wrap(i64.shr_u(w(tmp), k(30)));
    group.push(
      put(
        v,
        fold15(
          fold15(
            i32.xor(
              i32.and(i32.wrap(w(tmp)), c(0x3fffffff)),
              i32.xor(mid(), i32.shl(mid(), c(2))),
            ),
          ),
        ),
      ),
    );
    const advance = i32.xor(
      i32.shl(g(residue), c(8)),
      i32.shl(g(residue), c(4)),
    );
    group.push(
      put(
        residue,
        fold15(
          i32.xor(advance, i32.xor(i32.shl(g(v), c(2)), i32.shl(g(v), c(1)))),
        ),
      ),
    );
  }
  const label = loop.name + ".as-simd-crc16";
  group.push(
    put(pointer, i32.add(g(pointer), c(16))),
    m.br(label, i32.ge_u(remaining(), c(18))),
  );
  const seed = () => i32.and(g(state), c(65535));
  const bit = i32.and(
    i32.wrap(i64.popcnt(i64.xor(w(parity), i64.extend_u(g(residue))))),
    c(1),
  );
  const fast = m.block(null, [
    put(parity, i64.extend_u(seed())),
    put(
      residue,
      i32.xor(
        i32.and(seed(), c(32767)),
        i32.and(i32.sub(c(0), i32.shr_u(seed(), c(15))), c(3)),
      ),
    ),
    m.loop(label, m.block(null, group)),
    put(state, i32.xor(g(residue), i32.and(i32.sub(c(0), bit), c(0x8003)))),
  ]);
  // Two or more original tail iterations also restore the exact upper 16 bits
  // of an i32 accumulator that is observable after the loop.
  return m.block(null, [m.if(i32.and(range, safe), m.if(matches, fast)), expr]);
}
