import b from "assemblyscript/binaryen";
import { binary, byteLoop, constant, local, load } from "./byte-loop.js";
import { simdTarget, targetScheduleEnabled } from "./target.js";

export function crcFoldingEnabled(vector: boolean, speedBuild = false): boolean {
  const engine = process.env["AS_SIMD_ENGINE"];
  const armWords = speedBuild && simdTarget() === "arm64" &&
    (engine === "v8" || engine === "jsc" || engine === "wago");
  return targetScheduleEnabled(process.env["AS_SIMD_CRC_FOLD"], vector || armWords);
}

function transition(x: number, state: number, pointer: number) {
  const narrow = binary(x, b.AndInt32);
  const xor = binary(narrow && constant(narrow.right, 65535) ? narrow.left : x, b.XorInt32);
  if (!xor) return;
  // The input byte combines with the opposite end of the state from
  // the end being shifted in, for either wire bit order.
  for (const [shift, lookup] of [
    [xor.left, xor.right],
    [xor.right, xor.left],
  ]) {
    const highFirst = binary(shift, b.ShlInt32);
    const shifted = highFirst ?? binary(shift, b.ShrUInt32);
    const tableLoad = load(lookup, 2);
    const lowState = !highFirst && shifted && binary(shifted.left, b.AndInt32);
    const widthMask = shifted && binary(shifted.right, b.AndInt32);
    if (
      !shifted ||
      (local(shifted.left) !== state &&
        !(lowState && local(lowState.left) === state && constant(lowState.right, 65535))) ||
      (!constant(shifted.right, 8) && !(widthMask && constant(widthMask.left, 8) && constant(widthMask.right, 15))) ||
      !tableLoad
    )
      continue;
    const addr = binary(tableLoad.ptr, b.AddInt32);
    if (!addr) continue;
    for (const [base, scaledIndex] of [
      [addr.left, addr.right],
      [addr.right, addr.left],
    ]) {
      const baseLocal = local(base);
      if (baseLocal === undefined) {
        if (![b.ConstId, b.GlobalGetId].includes(b.getExpressionId(base)))
          continue;
      } else if (baseLocal === state || baseLocal === pointer) continue;
      // The compiler can truncate the scaled index for a u16 accumulator.
      // This mask is redundant once the byte index below is proven.
      const wide = binary(scaledIndex, b.AndInt32);
      const offset = wide && constant(wide.right, 65535) ? wide.left : scaledIndex;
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
        const shr = binary(hi, b.ShrUInt32);
        const input = load(byte, 1);
        const stateKey = highFirst ? shr && local(shr.left) === state && constant(shr.right, 8) : local(hi) === state;
        if (stateKey && input && local(input.ptr) === pointer) return { base, reflected: !highFirst };
      }
    }
  }
  return undefined;
}

function tableContents(reflected: boolean): number[] {
  const bytes: number[] = [];
  for (let value = 0; value < 256; value++) {
    let crc = reflected ? value : value << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = reflected ? (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0) :
        ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 65535;
    bytes.push(crc & 255, crc >>> 8);
  }
  return bytes;
}

const forwardTable = tableContents(false);
const reflectedTable = tableContents(true);
const reversedNibbles = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

function reflectBytes(m: b.Module, value: number, slot: number): number {
  const bits = m.local.tee(slot, value, b.v128);
  const nibble = () => m.i8x16.splat(m.i32.const(15));
  const lookup = (x: number) => m.i8x16.swizzle(m.v128.const(reversedNibbles), x);
  const lo = lookup(m.v128.and(bits, nibble()));
  const hi = lookup(m.v128.and(m.i16x8.shr_u(m.local.get(slot, b.v128), m.i32.const(4)), nibble()));
  return m.v128.or(m.i16x8.shl(lo, m.i32.const(4)), hi);
}

function reflectState(m: b.Module, value: number, slot: number): number {
  const { i32 } = m;
  for (const [shift, mask] of [[1, 0x5555], [2, 0x3333], [4, 0x0f0f], [8, 0x00ff]]) {
    value = i32.or(
      i32.shl(i32.and(m.local.tee(slot, value, b.i32), i32.const(mask)), i32.const(shift)),
      i32.and(i32.shr_u(m.local.get(slot, b.i32), i32.const(shift)), i32.const(mask)),
    );
  }
  return value;
}

// A mutable lookup table remains authoritative. Validate its contents for each
// invocation. An out-of-range table, unusual polynomial or short input takes
// the original byte loop. No private data segment or writable scratch is needed.
export function foldCrc16(m: b.Module, func: number, expr: number): number {
  const parsed = byteLoop(expr);
  if (!parsed || parsed.updates.length !== 1) return expr;
  const { loop, pointer, end } = parsed;
  const update = b.getExpressionInfo(parsed.updates[0]) as b.LocalSetInfo;
  if (
    update.id !== b.LocalSetId ||
    update.isTee ||
    update.index === pointer ||
    update.index === end
  )
    return expr;
  const state = update.index;
  const table = transition(update.value, state, pointer);
  if (
    !table ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)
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
  const tablePtr = () => m.copyExpression(table.base);
  const size = () => i64.shl(i64.extend_u(m.memory.size()), k(16));
  const remaining = () => i32.sub(g(end), g(pointer));
  const enough = i32.and(
    i32.lt_u(g(pointer), g(end)),
    i32.ge_u(remaining(), c(512)),
  );
  // A reflected u32 seed can shift bits above bit 15 into the checksum.
  const range = table.reflected ? i32.and(enough, i32.le_u(g(state), c(65535))) : enough;
  const safe = i32.and(
    i64.le_u(i64.extend_u(g(end)), size()),
    i64.le_u(i64.add(i64.extend_u(tablePtr()), k(512)), size()),
  );
  const simd = !!(m.getFeatures() & b.Features.SIMD128);
  const tableBytes = table.reflected ? reflectedTable : forwardTable;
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
  const engine = process.env["AS_SIMD_ENGINE"];
  const tuned = simdTarget() === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago");
  const lazy = (process.env["AS_SIMD_CRC_LAZY"] ?? (tuned ? "1" : "0")) === "1";
  const schedule = process.env["AS_SIMD_CRC_MIXED"];
  const mixed = simd && (schedule === "gp" || schedule === "extract") ? schedule : undefined;
  const reflectedState = table.reflected ? slot(b.i32) : undefined;
  const convert = () => reflectedState === undefined ? m.nop() :
    m.local.set(state, reflectState(m, g(state), reflectedState));
  const fast =
    !simd || targetScheduleEnabled(setting, true)
      ? stripedFold(m, slot, pointer, end, state, label, simd, lazy, mixed, table.reflected)
      : wordFold(m, slot, pointer, end, state, label, table.reflected);
  // Two or more original tail iterations also restore the exact upper 16 bits
  // of an i32 accumulator that is observable after the loop.
  const folded = table.reflected ? m.block(null, [convert(), fast, convert()]) : fast;
  return m.block(null, [m.if(i32.and(range, safe), m.if(matches, folded)), expr]);
}

function wordFold(
  m: b.Module,
  slot: (type: number) => number,
  pointer: number,
  end: number,
  state: number,
  label: string,
  reflected: boolean,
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
        reflected ? reflectBytes(m, m.v128.load(0, 1, g(pointer)), pair) : m.v128.load(0, 1, g(pointer)),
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
  lazy: boolean,
  mixed: "gp" | "extract" | undefined,
  reflected: boolean,
): number {
  const { i32, v128, i32x4 } = m,
    c = i32.const;
  const g = (n: number) => m.local.get(n, b.i32);
  const put = (n: number, x: number) => m.local.set(n, x);
  const zero = () => v128.const(Array(16).fill(0));
  const vectorInput = reflected && simd ? slot(b.v128) : undefined;
  const vectorWords = (offset: number) => {
    const input = v128.load(offset, 1, g(pointer));
    return m.i8x16.shuffle(
      vectorInput === undefined ? input : reflectBytes(m, input, vectorInput),
      zero(),
      [3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12],
    );
  };

  function stripeBank(simd: boolean, offsets: number[], extract = false) {
    const type = simd ? b.v128 : b.i64;
    const logic = simd ? v128 : m.i64;
    const vec = (n: number) => m.local.get(n, type);
    const lanes = simd ? 4 : 2;
    const residues = offsets.map(() => slot(type));
    const parity = slot(type), word = slot(type), tmp = slot(type), hi = slot(type);
    const block = extract ? slot(b.v128) : undefined;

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
    function words(offset: number, index: number): number {
      if (simd) return vectorWords(offset);
      if (block !== undefined) return m.i64x2.extract_lane(m.local.get(block, b.v128), index);
      // Reverse the two 32-bit input words independently in a GP register.
      const swap = (x: number, shift: number, mask: number) =>
        m.i64.or(
          m.i64.shl(
            m.i64.and(m.local.tee(tmp, x, type), splat(mask)),
            m.i64.const(shift),
          ),
          m.i64.and(m.i64.shr_u(vec(tmp), m.i64.const(shift)), splat(mask)),
        );
      let input = m.i64.load(offset, 1, g(pointer));
      if (reflected) input = swap(swap(swap(input, 1, 0x55555555), 2, 0x33333333), 4, 0x0f0f0f0f);
      return swap(swap(input, 8, 0x00ff00ff), 16, 0xffff);
    }
    function group(first: boolean): number[] {
      const statements = block === undefined ? [] : [put(block, vectorWords(offsets[0]))];
      for (const [index, acc] of residues.entries()) {
        const offset = offsets[index];
        let next = words(offset, index);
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
            first && index === 0 ? vec(word) : logic.xor(vec(parity), vec(word)),
          ),
        );
        // x^256 = x^4+x mod (x^15+x+1). The next word for each
        // residue is 32 bytes farther along the original stream.
        const input = first
          ? vec(word)
          : logic.xor(vec(word), logic.xor(left(vec(acc), 4), left(vec(acc), 1)));
        // One reduction leaves at most 18 bits per lane. The next shift
        // by four still fits in the same 32-bit lane, even in GP pairs.
        const residue = reduceLanes(input);
        statements.push(put(acc, lazy ? residue : reduceLanes(residue)));
      }
      return statements;
    }

    const parityWord = () => simd
      ? m.i64.xor(
          m.i64x2.extract_lane(vec(parity), 0),
          m.i64x2.extract_lane(vec(parity), 1),
        )
      : vec(parity);
    const residueWords = () => residues.flatMap(acc => Array.from({ length: lanes }, (_, lane) =>
      simd ? i32x4.extract_lane(vec(acc), lane) :
        i32.wrap(lane ? m.i64.shr_u(vec(acc), m.i64.const(32)) : vec(acc))));
    return { group, parityWord, residueWords };
  }

  // Keep the parity and residue chains in each register class independent
  // until the final stream-order merge.
  const banks = mixed ? [stripeBank(true, [0]), stripeBank(false, [16, 24], mixed === "extract")] :
    [stripeBank(simd, simd ? [0, 16] : [0, 8, 16, 24])];
  const scalar = slot(b.i32), r = slot(b.i32);
  const group = (first: boolean) => [
    ...banks.flatMap(bank => bank.group(first)),
    put(pointer, i32.add(g(pointer), c(32))),
  ];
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
  // Each Horner step accepts an 18-bit input, and the final x^8 step
  // reduces the entire residue below bit 15 before recovering parity.
  for (const [index, word] of banks.flatMap(bank => bank.residueWords()).entries()) {
    result.push(put(r, index === 0 ? word :
      i32.xor(word, reduce(i32.xor(i32.shl(g(r), c(4)), i32.shl(g(r), c(2)))))));
  }
  result.push(
    put(r, reduce(i32.xor(i32.shl(g(r), c(2)), i32.shl(g(r), c(1))))),
  );
  const parity = banks.map(bank => bank.parityWord()).reduce((a, b) => m.i64.xor(a, b));
  const bit = i32.and(
    i32.wrap(m.i64.popcnt(m.i64.xor(parity, m.i64.extend_u(g(r))))),
    c(1),
  );
  result.push(
    put(state, i32.xor(g(r), i32.and(i32.sub(c(0), bit), c(0x8003)))),
  );
  return m.block(null, result);
}
