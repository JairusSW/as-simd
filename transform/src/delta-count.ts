import b from "assemblyscript/binaryen";
import { packRecordMasks, recordCountUpdate } from "./native-record-count.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const zero = (m: b.Module) => m.v128.const(new Uint8Array(16));

export type DeltaCountSchedule = "ordered" | "staged" | "staged8" | "mixed" | "mixed8" | "extract" |
  "narrow" | "narrow8" | "narrow-gp8";

/** Keep the stored XOR in SIMD and count complete zero/nonzero records. */
export function batchDeltaCount(
  m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string,
  schedule: DeltaCountSchedule,
): number {
  if (body.length !== 5) return 0;
  const store = as<b.StoreInfo>(body[0], b.StoreId);
  const count = recordCountUpdate(m, body[1]);
  if (!store || store.bytes !== 16 || store.isAtomic || !count) return 0;
  const equal = count.equal;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;
  const delta = as<b.LocalSetInfo>(store.value, b.LocalSetId);
  if (delta && !delta.isTee) return 0;
  const xor = as<b.BinaryInfo>(delta?.value ?? store.value, b.BinaryId);
  if (!xor || xor.op !== b.XorVec128) return 0;

  function operand(expr: number) {
    const captured = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (captured && !captured.isTee) return;
    const load = as<b.LoadInfo>(captured?.value ?? expr, b.LoadId);
    if (!load || load.type !== b.v128 || load.bytes !== 16 || load.isAtomic) return;
    const cursor = local(load.ptr);
    if (cursor === undefined) return;
    return { load, cursor, captured };
  }
  const left = operand(xor.left), right = operand(xor.right);
  if (!left || !right) return 0;
  if (!delta || local(count.value) !== delta.index) {
    // A count may compare the two captured inputs instead of testing the
    // XOR. Re-reading memory after a store would be different on overlap.
    if (!count.pair || count.pair.op !== b.XorVec128 || !left.captured || !right.captured) return 0;
    const a = local(count.pair.left), bInput = local(count.pair.right);
    const x = left.captured.index, y = right.captured.index;
    if (!((a === x && bInput === y) || (a === y && bInput === x))) return 0;
  }

  const cursors = new Set([dst, left.cursor, right.cursor]);
  const advanced = new Set<number>();
  for (const expr of body.slice(2)) {
    const step = as<b.LocalSetInfo>(expr, b.LocalSetId);
    const add = step && as<b.BinaryInfo>(step.value, b.BinaryId);
    if (!step || step.isTee || advanced.has(step.index) || !cursors.has(step.index) ||
        !add || add.op !== b.AddInt32 || local(add.left) !== step.index ||
        as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return 0;
    advanced.add(step.index);
  }
  if (cursors.size !== 3) return 0;
  const updated = [...cursors, counter, saved, count.update.index,
    ...[left.captured, right.captured, delta].flatMap(capture => capture ? [capture.index] : [])];
  if (new Set(updated).size !== updated.length || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)) return 0;

  const staged = schedule !== "ordered";
  const mixed = schedule === "mixed" || schedule === "mixed8";
  const extract = schedule === "extract";
  const split = mixed || extract;
  const narrow = schedule === "narrow" || schedule === "narrow8" || schedule === "narrow-gp8";
  const popcount = schedule === "narrow-gp8";
  const width = schedule.endsWith("8") ? 8 : 4;
  const targetOffset = store.offset >>> 0;
  const sources = [left, right];
  if ([targetOffset, ...sources.map(source => source.load.offset >>> 0)].some(offset => offset > 0xffffffff - width * 16))
    return 0;

  const get = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const alloc = (type = b.v128) => raw._BinaryenFunctionAddVar(func, type);
  const total = alloc();
  const wordTotal = split ? alloc(b.i32) : undefined;
  const last = delta?.index ?? alloc();
  const loads: number[] = [];
  const stores: number[] = [];
  const masks: number[] = [];
  const wordCounts: number[] = [];
  const narrowedInputs: number[] = [];
  function countWordPair(low: number, high: number) {
    const any = m.i64.or(low, high);
    wordCounts.push(equal ? m.i64.eqz(any) : m.i64.ne(any, m.i64.const(0)));
  }
  for (let i = 0; i < width; ++i) {
    const offset = 16 * i;
    // The last record is always SIMD, so it restores the live input
    // captures and the last XOR even when earlier records use GP words.
    const wordRecord = split && i % (width / 2) === 0;
    if (mixed && wordRecord) {
      const pair = [0, 8].map(half => {
        const [a, c] = sources.map(({ load, cursor }) =>
          m.i64.load((load.offset >>> 0) + offset + half, Math.min(load.align, 8), get(cursor)));
        const slot = alloc(b.i64);
        loads.push(m.local.set(slot, m.i64.xor(a, c)));
        stores.push(m.i64.store(targetOffset + offset + half, Math.min(store.align, 8), get(dst), m.local.get(slot, b.i64)));
        return m.local.get(slot, b.i64);
      });
      countWordPair(pair[0], pair[1]);
      continue;
    }
    const [a, c] = sources.map(({ load, cursor, captured }) => {
      const read = m.v128.load((load.offset >>> 0) + offset, load.align, get(cursor));
      return captured ? m.local.tee(captured.index, read, b.v128) : read;
    });
    const difference = m.v128.xor(a, c);
    if (staged) {
      const slot = i === width - 1 ? last : alloc();
      loads.push(m.local.set(slot, difference));
      stores.push(m.v128.store(targetOffset + offset, store.align, get(dst), vec(slot)));
      if (extract && wordRecord) {
        countWordPair(m.i64x2.extract_lane(vec(slot), 0), m.i64x2.extract_lane(vec(slot), 1));
      } else if (narrow) {
        narrowedInputs.push(vec(slot));
      } else {
        masks.push(split ? m.i64x2.eq(vec(slot), zero(m)) : m.i32x4.eq(vec(slot), zero(m)));
      }
    } else {
      const write = m.v128.store(targetOffset + offset, store.align, get(dst), m.local.tee(last, difference, b.v128));
      masks.push(m.block(null, [write, m.i32x4.eq(vec(last), zero(m))], b.v128));
    }
  }

  const group = split ? 2 : 4;
  const accumulation: number[] = [];
  for (let i = 0; i < narrowedInputs.length; i += 4) {
    // Signed saturation preserves zero in both directions. Pack the raw
    // differences directly so each i32 lane is zero iff all 16 input
    // bytes of that record were equal.
    const a = m.i16x8.narrow_i32x4_s(narrowedInputs[i], narrowedInputs[i + 1]);
    const c = m.i16x8.narrow_i32x4_s(narrowedInputs[i + 2], narrowedInputs[i + 3]);
    const packed = m.i8x16.narrow_i16x8_s(a, c);
    const compare = equal ? m.i32x4.eq : m.i32x4.ne;
    masks.push(compare(packed, zero(m)));
  }
  if (popcount) {
    const low = m.i32x4.bitmask(masks[0]), high = m.i32x4.bitmask(masks[1]);
    const flags = m.i32.or(low, m.i32.shl(high, m.i32.const(4)));
    accumulation.push(m.local.set(count.update.index, m.i32.add(get(count.update.index), m.i32.popcnt(flags))));
    masks.length = 0;
  }
  for (let i = 0; i < masks.length; i += group) {
    const lane = split ? m.i64x2 : m.i32x4;
    const records = narrow ? masks.slice(i, i + group) : packRecordMasks(m, masks.slice(i, i + group), !split, equal);
    for (const record of records) accumulation.push(m.local.set(total, lane.sub(vec(total), record)));
  }
  if (wordTotal !== undefined)
    accumulation.push(m.local.set(wordTotal, m.i32.add(get(wordTotal), wordCounts.reduce((a, c) => m.i32.add(a, c)))));
  const enough = () => m.i32.ge_u(get(counter), m.i32.const(width));
  const span = () => m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4));
  const start = (cursor: number, offset: number) => m.i64.add(m.i64.extend_u(get(cursor)), m.i64.const(offset));
  const end = (cursor: number, offset: number) => m.i64.add(start(cursor, offset), span());
  const fits = (cursor: number, offset: number) => m.i64.le_u(end(cursor, offset),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)));
  const checks = [fits(dst, targetOffset), ...sources.map(({ cursor, load }) => fits(cursor, load.offset >>> 0))];
  if (staged) for (const { cursor, load } of sources) {
    const offset = load.offset >>> 0;
    checks.push(m.i32.or(
      m.i32.or(m.i64.le_u(end(dst, targetOffset), start(cursor, offset)),
        m.i64.le_u(end(cursor, offset), start(dst, targetOffset))),
      m.i64.eq(start(dst, targetOffset), start(cursor, offset)),
    ));
  }
  const reduced = split ? m.i32.wrap(m.i64.add(m.i64x2.extract_lane(vec(total), 0), m.i64x2.extract_lane(vec(total), 1))) : m.i32.add(
    m.i32.add(m.i32x4.extract_lane(vec(total), 0), m.i32x4.extract_lane(vec(total), 1)),
    m.i32.add(m.i32x4.extract_lane(vec(total), 2), m.i32x4.extract_lane(vec(total), 3)),
  );
  return m.if(m.if(enough(), checks.reduce((a, c) => m.i32.and(a, c)), m.i32.const(0)), m.block(null, [
    ...(popcount ? [] : [m.local.set(total, zero(m))]),
    ...(wordTotal === undefined ? [] : [m.local.set(wordTotal, m.i32.const(0))]),
    m.loop(label, m.block(null, [...loads, ...stores, ...accumulation,
      ...[...cursors].map(cursor => m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(width * 16)))),
      m.local.set(counter, m.i32.sub(get(counter), m.i32.const(width))),
      m.br(label, enough()),
    ])),
    ...(popcount ? [] : [m.local.set(count.update.index, m.i32.add(get(count.update.index),
      wordTotal === undefined ? reduced : m.i32.add(reduced, get(wordTotal))))]),
  ]));
}
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
