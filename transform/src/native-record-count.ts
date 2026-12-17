import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";
import { wholeVectorEquality } from "./vector-equality.js";
import { ExpressionRewriter } from "./visitor.js";

type SparseRecordSchedule = "field-words8" | "field-mixed8" | "x64-field-mixed8" | "x64-field-trim32";
export type RecordCountSchedule = "pairs4" | "pairs8" | "narrow4" | "narrow8" | "words8" | "mixed8" |
  "trim8" | "trim32" | "shuffle4" | "packed-mixed8" | SparseRecordSchedule;

export function sparseRecordSchedule(speedBuild: boolean): SparseRecordSchedule | undefined {
  if (!speedBuild || process.env["AS_SIMD_NATIVE_RECORD_COUNT"] !== undefined ||
      process.env["AS_SIMD_SPARSE_RECORD_COUNT"] === "0") return;
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  if (target === "arm64") {
    if (engine === "wago") return "field-words8";
    if (engine === "v8" || engine === "jsc") return "field-mixed8";
  } else if (target === "x64") {
    if (engine === "wago") return "x64-field-trim32";
    if (engine === "v8" || engine === "jsc") return "x64-field-mixed8";
  }
  return undefined;
}

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;

function narrowField(bits: bigint) {
  const mask = BigInt.asUintN(64, bits);
  if (mask === 0n) return;
  let first = 0, last = 7;
  while (((mask >> BigInt(first * 8)) & 255n) === 0n) first++;
  while (((mask >> BigInt(last * 8)) & 255n) === 0n) last--;
  const span = last - first + 1;
  const bytes = span <= 1 ? 1 : span <= 2 ? 2 : span <= 4 ? 4 : 8;
  const offset = Math.min(first, 8 - bytes);
  const fieldMask = mask >> BigInt(offset * 8);
  return { bytes, offset, mask: fieldMask === (1n << BigInt(bytes * 8)) - 1n ? -1n : fieldMask };
}

export function exposeNativeRecordMasks(m: b.Module): void {
  const functions = new Set<number>();
  class Masks extends ExpressionRewriter {
    protected rewrite(expr: number): number {
      const test = as<b.UnaryInfo>(expr, b.UnaryId);
      if (test?.op !== b.AnyTrueVec128) return expr;
      const mask = as<b.BinaryInfo>(test.value, b.BinaryId);
      if (mask?.op === b.AndVec128 && (
        local(mask.left) !== undefined && as<b.BinaryInfo>(mask.right, b.BinaryId)?.op === b.XorVec128 ||
        local(mask.right) !== undefined && as<b.BinaryInfo>(mask.left, b.BinaryId)?.op === b.XorVec128
      )) functions.add(this.currentFunction);
      return expr;
    }
  }
  new Masks(m).run();
  for (const func of functions) m.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals", "vacuum"]);
}

export function recordCountUpdate(m: b.Module, expr: number) {
  const update = as<b.LocalSetInfo>(expr, b.LocalSetId);
  const sum = update && as<b.BinaryInfo>(update.value, b.BinaryId);
  if (!update || update.isTee || sum?.op !== b.AddInt32) return;
  const term = local(sum.left) === update.index ? sum.right : local(sum.right) === update.index ? sum.left : 0;
  if (!term) return;
  const scalar = b.getExpressionId(term) === b.BinaryId ? wholeVectorEquality(m, term) : term;
  const invert = as<b.UnaryInfo>(scalar, b.UnaryId);
  const compareZero = as<b.BinaryInfo>(scalar, b.BinaryId);
  const normalizes = compareZero?.op === b.NeInt32 || compareZero?.op === b.EqInt32;
  const rightZero = normalizes && as<b.ConstInfo>(compareZero.right, b.ConstId)?.value === 0;
  const leftZero = normalizes && as<b.ConstInfo>(compareZero.left, b.ConstId)?.value === 0;
  const equal = invert?.op === b.EqZInt32 || ((leftZero || rightZero) && compareZero?.op === b.EqInt32);
  const test = rightZero ? compareZero.left : leftZero ? compareZero.right :
    invert?.op === b.EqZInt32 ? invert.value : scalar;
  const pred = as<b.UnaryInfo>(test, b.UnaryId);
  const pair = pred && as<b.BinaryInfo>(pred.value, b.BinaryId);
  return pred?.op === b.AnyTrueVec128 ? { update, equal, value: pred.value, pair } : undefined;
}

/** Accumulate whole-record equality in SIMD lanes and reduce after the bulk loop. */
export function batchNativeRecordCount(
  m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string,
  schedule: RecordCountSchedule, range?: { minimum: number; maximum?: number },
): number {
  if (body.length < 2 || body.length > 3) return 0;
  const count = recordCountUpdate(m, body[0]);
  if (!count) return 0;
  const { update, equal } = count;
  let pair = count.pair;
  let sampled: number | undefined;
  if (pair?.op === b.AndVec128) {
    const rightMask = as<b.ConstInfo>(pair.right, b.ConstId);
    sampled = rightMask ? pair.right : as<b.ConstInfo>(pair.left, b.ConstId) ? pair.left : undefined;
    pair = sampled === undefined ? undefined :
      as<b.BinaryInfo>(sampled === pair.right ? pair.left : pair.right, b.BinaryId);
  }
  if (pair?.op !== b.XorVec128 || (range && sampled === undefined)) return 0;

  const cursors: number[] = [];
  for (const expr of body.slice(1)) {
    const advance = as<b.LocalSetInfo>(expr, b.LocalSetId);
    const add = advance && as<b.BinaryInfo>(advance.value, b.BinaryId);
    if (!advance || advance.isTee || add?.op !== b.AddInt32 || local(add.left) !== advance.index ||
        as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return 0;
    cursors.push(advance.index);
  }
  const changing = new Set([counter, saved, update.index, ...cursors]);
  if (changing.size !== 3 + cursors.length || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)) return 0;

  const width = schedule.endsWith("8") || schedule === "trim32" || schedule === "x64-field-trim32" ? 8 : 4;
  const get = (i: number) => m.local.get(i, b.i32);
  const maxOffsets = new Map<number, number>();
  function streamLoad(expr: number) {
    const load = as<b.LoadInfo>(expr, b.LoadId);
    if (!load || load.type !== b.v128 || load.isAtomic || load.bytes !== 16) return;
    const base = local(load.ptr);
    const at = load.offset >>> 0;
    if (base === undefined || !cursors.includes(base) || at > 0xffffffff - width * 16) return;
    maxOffsets.set(base, Math.max(maxOffsets.get(base) ?? 0, at));
    return { base, at, align: load.align };
  }
  function operand(expr: number, offset: number): number {
    const info = b.getExpressionInfo(expr);
    if (info.type !== b.v128) return 0;
    if (info.id === b.ConstId || info.id === b.LocalGetId) {
      if (info.id === b.LocalGetId && changing.has((info as b.LocalGetInfo).index)) return 0;
      return m.copyExpression(expr);
    }
    if (info.id === b.LoadId) {
      const load = streamLoad(expr);
      return load ? m.v128.load(load.at + offset, load.align, get(load.base)) : 0;
    }
    if (info.id !== b.BinaryId) return 0;
    const bitwise = info as b.BinaryInfo;
    const combine = bitwise.op === b.AndVec128 ? m.v128.and : bitwise.op === b.OrVec128 ? m.v128.or :
      bitwise.op === b.XorVec128 ? m.v128.xor : bitwise.op === b.AndNotVec128 ? m.v128.andnot : undefined;
    if (!combine) return 0;
    const a = operand(bitwise.left, offset), c = operand(bitwise.right, offset);
    return a && c ? combine(a, c) : 0;
  }

  const x64Mixed = schedule === "x64-field-mixed8";
  const x64Trimmed = schedule === "x64-field-trim32";
  const packedMixed = schedule === "packed-mixed8";
  const fieldSchedule = schedule === "field-words8" || schedule === "field-mixed8" || x64Mixed || x64Trimmed;
  const mixed = schedule === "mixed8" || schedule === "field-mixed8" || x64Mixed || packedMixed;
  let trimmed = schedule === "trim8" || schedule === "trim32" || x64Trimmed || packedMixed;
  const wordsOnly = schedule === "words8" || schedule === "field-words8" || trimmed && !mixed;
  if ((fieldSchedule || trimmed) && sampled === undefined) return 0;
  const wordA = mixed || wordsOnly ? streamLoad(pair.left) : undefined;
  const wordB = mixed || wordsOnly ? streamLoad(pair.right) : undefined;
  if ((mixed || wordsOnly) && (!wordA || !wordB)) return 0;
  const maskValue = sampled === undefined ? undefined : as<b.ConstInfo>(sampled, b.ConstId)?.value;
  const maskBytes = Array.isArray(maskValue) || maskValue instanceof Uint8Array ? maskValue : undefined;
  const positions: number[] = [];
  const shuffle = schedule === "shuffle4";
  if (shuffle || packedMixed) {
    if (maskBytes?.length !== 16 || shuffle && maskBytes.some(byte => byte !== 0 && byte !== 255)) return 0;
    for (const [byte, value] of maskBytes.entries()) if (value) positions.push(byte);
    if (!positions.length || positions.length > 8) return 0;
  }
  let lowMask = -1n, highMask = -1n;
  if ((mixed || wordsOnly) && sampled !== undefined) {
    if (maskBytes?.length !== 16) return 0;
    function maskWord(bytes: ArrayLike<number>, offset: number): bigint {
      let bits = 0n;
      for (let byte = 0; byte < 8; ++byte) bits |= BigInt(bytes[offset + byte] & 255) << BigInt(byte * 8);
      return BigInt.asIntN(64, bits);
    }
    lowMask = maskWord(maskBytes, 0);
    highMask = maskWord(maskBytes, 8);
    if (packedMixed && [lowMask, highMask].some(bits => (narrowField(bits)?.bytes ?? 0) > 4)) return 0;
    if (fieldSchedule) {
      const low = narrowField(lowMask), high = narrowField(highMask);
      if (!low && !high) return 0;
      if ((x64Mixed || x64Trimmed) && ((low?.bytes ?? 0) > 4 || (high?.bytes ?? 0) > 4)) return 0;
      if (low && high) {
        // Unequal whole subwords can be compared directly without masks.
        if ((schedule !== "field-words8" && !x64Mixed) || low.bytes > 4 || high.bytes > 4 ||
            low.bytes === high.bytes || low.mask !== -1n || high.mask !== -1n) return 0;
        if (schedule === "field-words8") trimmed = true;
      }
      // ARM64 JS and AMD64 Wago already handle whole selected bytes well in SIMD.
      if ((schedule === "field-mixed8" || x64Trimmed) &&
          !maskBytes.some(byte => (byte & 255) !== 0 && (byte & 255) !== 255)) return 0;
    } else if (range && lowMask !== highMask) return 0;
  }
  const addVar = (type: number) => (b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number })
    ._BinaryenFunctionAddVar(func, type);
  const packed = shuffle || packedMixed;
  const narrow = packed ? positions.length <= 4 : schedule === "narrow4" || schedule === "narrow8" || mixed;
  const stages: number[] = [];
  const masks: number[] = [];
  const wordTests: number[] = [];
  const fields = trimmed ? [narrowField(lowMask), narrowField(highMask)] : [];
  const narrowCompare = trimmed && schedule !== "trim8" && fields.every(field => field?.bytes !== 8);
  const fieldOps = narrowCompare ? m.i32 : m.i64;
  const fieldConst = (value: bigint) => narrowCompare ? m.i32.const(Number(value) | 0) : m.i64.const(value);
  for (let i = 0; i < width; ++i) {
    if (wordA && wordB && (wordsOnly || (i & 1))) {
      const load = (source: NonNullable<typeof wordA>, half: number) =>
        m.i64.load(source.at + 16 * i + half, Math.min(source.align, 8), get(source.base));
      const difference = (half: number) => m.i64.xor(load(wordA, half), load(wordB, half));
      const mask = (value: number, bits: bigint) => bits === -1n ? value : m.i64.and(value, m.i64.const(bits));
      const readField = (source: NonNullable<typeof wordA>, half: number, field: NonNullable<ReturnType<typeof narrowField>>) => {
        const offset = source.at + 16 * i + half * 8 + field.offset;
        const align = Math.min(source.align, field.bytes);
        const addr = get(source.base);
        if (field.bytes === 8) return m.i64.load(offset, align, addr);
        const load = field.bytes === 1 ? m.i32.load8_u : field.bytes === 2 ? m.i32.load16_u : m.i32.load;
        const loaded = load(offset, align, addr);
        return narrowCompare ? loaded : m.i64.extend_u(loaded);
      };
      // Both original 16-byte reads are covered by the span guard, even when
      // the mask lets the GP path skip both loads of an unobserved half.
      const inspected = trimmed ? fields.flatMap((field, half) => {
        if (!field) return [];
        const compared = fieldOps.xor(readField(wordA, half, field), readField(wordB, half, field));
        return [field.mask === -1n ? compared : fieldOps.and(compared, fieldConst(field.mask))];
      }).reduce((a, c) => fieldOps.or(a, c), fieldConst(0n)) :
        lowMask === highMask ? mask(m.i64.or(difference(0), difference(8)), lowMask) :
        lowMask === 0n ? mask(difference(8), highMask) :
        highMask === 0n ? mask(difference(0), lowMask) :
        m.i64.or(mask(difference(0), lowMask), mask(difference(8), highMask));
      const test = equal ? fieldOps.eqz(inspected) : fieldOps.ne(inspected, fieldConst(0n));
      if (mixed) {
        const slot = addVar(b.i32);
        stages.push(m.local.set(slot, test));
        wordTests.push(get(slot));
      } else wordTests.push(test);
      continue;
    }
    const a = operand(pair.left, 16 * i), c = operand(pair.right, 16 * i);
    if (!a || !c) return 0;
    if (shuffle) {
      masks.push(m.v128.xor(a, c));
      continue;
    }
    const eq = narrow ? m.i32x4.eq : m.i64x2.eq;
    const mask = packedMixed ? m.v128.xor(a, c) : sampled === undefined ? eq(a, c) :
      eq(m.v128.and(m.v128.xor(a, c), m.copyExpression(sampled)), m.v128.const(Array(16).fill(0)));
    if (mixed) {
      const slot = addVar(b.v128);
      stages.push(m.local.set(slot, mask));
      masks.push(m.local.get(slot, b.v128));
    } else masks.push(mask);
  }
  if (!maxOffsets.size) return 0;
  const tests = wordsOnly ? [] : packed ? compareSampledRecords(m, masks, positions, equal, packedMixed ? maskBytes : undefined) :
    schedule === "narrow8" ? [...packRecordMasks(m, masks.slice(0, 4), true, equal),
      ...packRecordMasks(m, masks.slice(4), true, equal)] : packRecordMasks(m, masks, narrow, equal);
  const total = wordsOnly ? 0 : addVar(b.v128);
  const vec = () => m.local.get(total, b.v128);
  const lane = narrow ? m.i32x4 : m.i64x2;
  const inside = tests.map(mask => m.local.set(total, lane.sub(vec(), mask)));
  if (wordTests.length) {
    let partial = wordTests;
    while (partial.length > 1) {
      const summed: number[] = [];
      for (let i = 0; i < partial.length; i += 2) summed.push(m.i32.add(partial[i], partial[i + 1]));
      partial = summed;
    }
    inside.push(m.local.set(update.index, m.i32.add(get(update.index), partial[0])));
  }
  const enough = () => m.i32.ge_u(get(counter), m.i32.const(width));
  const size = () => m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4));
  const fits = [...maxOffsets].map(([base, offset]) => m.i64.le_u(
    m.i64.add(m.i64.add(m.i64.extend_u(get(base)), size()), m.i64.const(offset)),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))));
  const extract = wordsOnly ? 0 : narrow
    ? m.i32.add(
      m.i32.add(m.i32x4.extract_lane(vec(), 0), m.i32x4.extract_lane(vec(), 1)),
      m.i32.add(m.i32x4.extract_lane(vec(), 2), m.i32x4.extract_lane(vec(), 3)))
    : m.i32.wrap(m.i64.add(m.i64x2.extract_lane(vec(), 0), m.i64x2.extract_lane(vec(), 1)));
  const enter = range?.maximum !== undefined
    ? m.i32.le_u(m.i32.sub(get(counter), m.i32.const(range.minimum)), m.i32.const(range.maximum - range.minimum))
    : range ? m.i32.ge_u(get(counter), m.i32.const(range.minimum)) : enough();
  return m.if(m.if(enter, fits.reduce((a, c) => m.i32.and(a, c)), m.i32.const(0)), m.block(null, [
    ...(wordsOnly ? [] : [m.local.set(total, m.v128.const(new Uint8Array(16)))]),
    m.loop(label, m.block(null, [
      ...stages,
      ...inside,
      ...cursors.map(index => m.local.set(index, m.i32.add(get(index), m.i32.const(width * 16)))),
      m.local.set(counter, m.i32.sub(get(counter), m.i32.const(width))),
      m.br(label, enough()),
    ])),
    ...(wordsOnly ? [] : [m.local.set(update.index, m.i32.add(get(update.index), extract))]),
  ]));
}

/** Pack sampled bytes and their masks before comparing each record with zero. */
function compareSampledRecords(m: b.Module, differences: number[], positions: number[], equal: boolean,
  maskBytes?: ArrayLike<number>): number[] {
  const narrow = positions.length <= 4;
  const selected = Array.from({ length: narrow ? 4 : 8 }, (_, i) => positions[i % positions.length]);
  const pair = [...selected, ...selected.map(byte => byte + 16)];
  // Two 4-byte records occupy a half-vector. The upper half is discarded.
  const mask = narrow ? [...pair, ...pair] : pair;
  const lo = m.i8x16.shuffle(differences[0], differences[1], mask);
  const hi = m.i8x16.shuffle(differences[2], differences[3], mask);
  const zero = () => m.v128.const(new Uint8Array(16));
  const bits = maskBytes && Array.from({ length: 16 }, (_, i) => maskBytes[selected[i % selected.length]]);
  const inspect = (value: number) => bits && bits.some(byte => byte !== 255)
    ? m.v128.and(value, m.v128.const(bits)) : value;
  if (!narrow) {
    const cmp = equal ? m.i64x2.eq : m.i64x2.ne;
    return [cmp(inspect(lo), zero()), cmp(inspect(hi), zero())];
  }
  const merged = m.i8x16.shuffle(lo, hi, [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]);
  return [equal ? m.i32x4.eq(inspect(merged), zero()) : m.i32x4.ne(inspect(merged), zero())];
}

/** Pack equality masks so each lane describes one complete record. */
export function packRecordMasks(m: b.Module, masks: number[], narrow: boolean, equal: boolean): number[] {
  const tests: number[] = [];
  if (narrow) {
    // Four packed byte masks in each i32 lane describe one record.
    const low = m.i16x8.narrow_i32x4_s(masks[0], masks[1]);
    const high = m.i16x8.narrow_i32x4_s(masks[2], masks[3]);
    const packed = m.i8x16.narrow_i16x8_s(low, high);
    const full = m.i32x4.splat(m.i32.const(-1));
    tests.push(equal ? m.i32x4.eq(packed, full) : m.i32x4.ne(packed, full));
  } else {
    for (let i = 0; i < masks.length; i += 2) {
      // Keep one 32-bit word from each all-ones comparison lane. The
      // resulting i64 lanes each hold the two halves of one record.
      const packed = m.i8x16.shuffle(masks[i], masks[i + 1],
        [0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27]);
      const full = m.i64x2.splat(m.i64.const(-1));
      tests.push(equal ? m.i64x2.eq(packed, full) : m.i64x2.ne(packed, full));
    }
  }

  return tests;
}
