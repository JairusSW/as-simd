import b from "assemblyscript/binaryen";
import { packRecordMasks, recordCountUpdate } from "./native-record-count.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const zero = (m: b.Module) => m.v128.const(new Uint8Array(16));

/** Keep the stored XOR in SIMD and count complete zero/nonzero records. */
export function batchDeltaCount(
  m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, staged: boolean,
): number {
  if (body.length !== 5) return 0;
  const store = as<b.StoreInfo>(body[0], b.StoreId);
  const count = recordCountUpdate(m, body[1]);
  if (!store || store.bytes !== 16 || store.isAtomic || !count) return 0;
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

  const width = 4;
  const targetOffset = store.offset >>> 0;
  const sources = [left, right];
  if ([targetOffset, ...sources.map(source => source.load.offset >>> 0)].some(offset => offset > 0xffffffff - width * 16))
    return 0;

  const get = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const alloc = () => raw._BinaryenFunctionAddVar(func, b.v128);
  const total = alloc();
  const last = delta?.index ?? alloc();
  const loads: number[] = [];
  const stores: number[] = [];
  const masks: number[] = [];
  for (let i = 0; i < width; ++i) {
    const offset = 16 * i;
    const [a, c] = sources.map(({ load, cursor, captured }) => {
      const read = m.v128.load((load.offset >>> 0) + offset, load.align, get(cursor));
      return captured ? m.local.tee(captured.index, read, b.v128) : read;
    });
    const difference = m.v128.xor(a, c);
    if (staged) {
      const slot = i === width - 1 ? last : alloc();
      loads.push(m.local.set(slot, difference));
      stores.push(m.v128.store(targetOffset + offset, store.align, get(dst), vec(slot)));
      masks.push(m.i32x4.eq(vec(slot), zero(m)));
    } else {
      const write = m.v128.store(targetOffset + offset, store.align, get(dst), m.local.tee(last, difference, b.v128));
      masks.push(m.block(null, [write, m.i32x4.eq(vec(last), zero(m))], b.v128));
    }
  }

  const [records] = packRecordMasks(m, masks, true, count.equal);
  const addRecords = m.local.set(total, m.i32x4.sub(vec(total), records));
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
  const reduced = m.i32.add(
    m.i32.add(m.i32x4.extract_lane(vec(total), 0), m.i32x4.extract_lane(vec(total), 1)),
    m.i32.add(m.i32x4.extract_lane(vec(total), 2), m.i32x4.extract_lane(vec(total), 3)),
  );
  return m.if(m.if(enough(), checks.reduce((a, c) => m.i32.and(a, c)), m.i32.const(0)), m.block(null, [
    m.local.set(total, zero(m)),
    m.loop(label, m.block(null, [...loads, ...stores, addRecords,
      ...[...cursors].map(cursor => m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(width * 16)))),
      m.local.set(counter, m.i32.sub(get(counter), m.i32.const(width))),
      m.br(label, enough()),
    ])),
    m.local.set(count.update.index, m.i32.add(get(count.update.index), reduced)),
  ]));
}
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
