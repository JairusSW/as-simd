import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { simdTarget } from "./target.js";

export function crcFoldingEnabled(): boolean {
  const setting = process.env["AS_SIMD_CRC_FOLD"];
  return setting === "1" || (simdTarget() === "x64" && setting !== "0");
}

// The vector visitor schedules SIMD modules. A scalar-only module uses the
// same recurrence proof once, before the iterative SWAR expression rewrites.
export class ScalarCrcRewriter extends ExpressionRewriter {
  protected rewrite(expr: number): number {
    return b.getExpressionId(expr) === b.LoopId
      ? foldCrc16(this.module, this.currentFunction, expr)
      : expr;
  }
}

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
  const { i32, i64 } = m,
    c = i32.const,
    k = i64.const;
  const g = (n: number) => m.local.get(n, b.i32);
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
  const simd = !!(m.getFeatures() & b.Features.SIMD128);
  let matches: number;
  if (simd) {
    let difference = m.v128.const(Array(16).fill(0));
    for (let i = 0; i < 512; i += 16)
      difference = m.v128.or(
        difference,
        m.v128.xor(
          m.v128.load(i, 1, tablePtr()),
          m.v128.const(tableBytes.slice(i, i + 16)),
        ),
      );
    matches = i32.eqz(m.v128.any_true(difference));
  } else {
    let difference = i64.const(0);
    for (let i = 0; i < 512; i += 8) {
      let expected = 0n;
      for (let j = 7; j >= 0; j--)
        expected = (expected << 8n) | BigInt(tableBytes[i + j]);
      difference = i64.or(
        difference,
        i64.xor(i64.load(i, 1, tablePtr()), i64.const(expected)),
      );
    }
    matches = i64.eqz(difference);
  }
  const label = loop.name + ".as-simd-crc16";
  const setting = process.env["AS_SIMD_CRC_STRIPES"];
  const fast =
    !simd || setting === "1" || (setting !== "0" && simdTarget() === "x64")
      ? stripedFold(m, slot, pointer, end, state, label, simd)
      : wordFold(m, slot, pointer, end, state, label);
  // Two or more original tail iterations also restore the exact upper 16 bits
  // of an i32 accumulator that is observable after the loop.
  return m.block(null, [m.if(i32.and(range, safe), m.if(matches, fast)), expr]);
}

function wordFold(
  m: b.Module,
  slot: (type: number) => number,
  pointer: number,
  end: number,
  state: number,
  label: string,
): number {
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
  const remaining = () => i32.sub(g(end), g(pointer));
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
  group.push(
    put(pointer, i32.add(g(pointer), c(16))),
    m.br(label, i32.ge_u(remaining(), c(18))),
  );
  const seed = () => i32.and(g(state), c(65535));
  const bit = i32.and(
    i32.wrap(i64.popcnt(i64.xor(w(parity), i64.extend_u(g(residue))))),
    c(1),
  );
  return m.block(null, [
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
}

function stripedFold(
  m: b.Module,
  slot: (type: number) => number,
  pointer: number,
  end: number,
  state: number,
  label: string,
  simd: boolean,
): number {
  const { i32, v128, i32x4 } = m,
    c = i32.const;
  const type = simd ? b.v128 : b.i64;
  const logic = simd ? v128 : m.i64;
  const g = (n: number) => m.local.get(n, b.i32),
    vec = (n: number) => m.local.get(n, type);
  const put = (n: number, x: number) => m.local.set(n, x);
  const lanes = simd ? 4 : 2;
  const residues = Array.from({ length: 8 / lanes }, () => slot(type));
  const parity = slot(type),
    word = slot(type),
    tmp = slot(type),
    hi = slot(type);
  const scalar = slot(b.i32),
    r = slot(b.i32);
  const zero = () => v128.const(Array(16).fill(0));
  const splat = (value: number) =>
    simd ? i32x4.splat(c(value)) : m.i64.const(BigInt(value) * 0x100000001n);
  const left = (x: number, bits: number) =>
    simd ? i32x4.shl(x, c(bits)) : m.i64.shl(x, m.i64.const(bits));
  const upper = () =>
    simd
      ? i32x4.shr_u(vec(tmp), c(15))
      : m.i64.and(m.i64.shr_u(vec(tmp), m.i64.const(15)), splat(0x1ffff));
  const reduceLanes = (x: number) =>
    logic.xor(
      logic.and(m.local.tee(tmp, x, type), splat(0x7fff)),
      logic.xor(m.local.tee(hi, upper(), type), left(vec(hi), 1)),
    );
  function words(offset: number): number {
    if (simd)
      return m.i8x16.shuffle(
        v128.load(offset, 1, g(pointer)),
        zero(),
        [3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12],
      );
    // Reverse the two 32-bit input words independently in a GP register.
    const swap = (x: number, shift: number, mask: number) =>
      m.i64.or(
        m.i64.shl(
          m.i64.and(m.local.tee(tmp, x, type), splat(mask)),
          m.i64.const(shift),
        ),
        m.i64.and(m.i64.shr_u(vec(tmp), m.i64.const(shift)), splat(mask)),
      );
    return swap(
      swap(m.i64.load(offset, 1, g(pointer)), 8, 0x00ff00ff),
      16,
      0xffff,
    );
  }
  function group(first: boolean): number[] {
    const statements: number[] = [];
    for (const [index, acc] of residues.entries()) {
      const offset = index * lanes * 4;
      let next = words(offset);
      // An initial CRC is equivalent to XORing its low 16 bits into the
      // first two input bytes. This also accounts for the seed's parity.
      if (first && !offset)
        next = logic.xor(
          next,
          simd
            ? i32x4.replace_lane(zero(), 0, i32.shl(g(state), c(16)))
            : m.i64.extend_u(i32.shl(g(state), c(16))),
        );
      statements.push(
        put(word, next),
        put(
          parity,
          first && !offset ? vec(word) : logic.xor(vec(parity), vec(word)),
        ),
      );
      // x^256 = x^4+x mod (x^15+x+1). The next word for each
      // residue is 32 bytes farther along the original stream.
      const input = first
        ? vec(word)
        : logic.xor(vec(word), logic.xor(left(vec(acc), 4), left(vec(acc), 1)));
      statements.push(put(acc, reduceLanes(reduceLanes(input))));
    }
    statements.push(put(pointer, i32.add(g(pointer), c(32))));
    return statements;
  }
  const more = () => i32.ge_u(i32.sub(g(end), g(pointer)), c(34));
  const result = [
    ...group(true),
    m.loop(label, m.block(null, [...group(false), m.br(label, more())])),
  ];
  const reduce = (x: number) =>
    i32.xor(
      i32.and(m.local.tee(scalar, x, b.i32), c(32767)),
      i32.xor(
        i32.shr_u(g(scalar), c(15)),
        i32.shl(i32.shr_u(g(scalar), c(15)), c(1)),
      ),
    );
  // Concatenate the residues in word order using x^32 = x^4+x^2.
  for (const acc of residues)
    for (let lane = 0; lane < lanes; lane++) {
      const word = simd
        ? i32x4.extract_lane(vec(acc), lane)
        : i32.wrap(lane ? m.i64.shr_u(vec(acc), m.i64.const(32)) : vec(acc));
      result.push(
        put(
          r,
          acc === residues[0] && lane === 0
            ? word
            : i32.xor(
                word,
                reduce(i32.xor(i32.shl(g(r), c(4)), i32.shl(g(r), c(2)))),
              ),
        ),
      );
    }
  result.push(
    put(r, reduce(i32.xor(i32.shl(g(r), c(2)), i32.shl(g(r), c(1))))),
  );
  const p = simd
    ? m.i64.xor(
        m.i64x2.extract_lane(vec(parity), 0),
        m.i64x2.extract_lane(vec(parity), 1),
      )
    : vec(parity);
  const bit = i32.and(
    i32.wrap(m.i64.popcnt(m.i64.xor(p, m.i64.extend_u(g(r))))),
    c(1),
  );
  result.push(
    put(state, i32.xor(g(r), i32.and(i32.sub(c(0), bit), c(0x8003)))),
  );
  return m.block(null, result);
}
