import b from "assemblyscript/binaryen";
import type { BoxAverageInputs } from "./packed-arithmetic.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

const local = (expr: number) => b.getExpressionId(expr) === b.LocalGetId
  ? (b.getExpressionInfo(expr) as b.LocalGetInfo).index : undefined;

/** Carry the vertical average and its rounding bit into the next horizontal window. */
export function reuseBoxRows(m: b.Module, func: number, body: readonly number[], storeIndex: number, box: BoxAverageInputs,
  count: number, saved: number, name: string, width: number, minimum: number): number {
  if ((width !== 2 && width !== 4) || !m.hasMemory() || m.getMemoryInfo().shared || body.length - storeIndex !== 4 ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)) return 0;
  const store = b.getExpressionInfo(body[storeIndex]) as b.StoreInfo;
  if (store.id !== b.StoreId || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;

  const setup = new Map<number, number>();
  for (const expr of body.slice(0, storeIndex)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.type !== b.none || set.isTee ||
        set.index === count || set.index === saved || setup.has(set.index)) return 0;
    setup.set(set.index, set.value);
  }
  const offsets = new Map<number, number[]>();
  for (const input of box.inputs) {
    const value = b.getExpressionInfo(input) as b.LocalSetInfo;
    const loaded = value.id === b.LocalSetId && value.isTee ? value.value :
      value.id === b.LocalGetId ? setup.get(value.index) : undefined;
    if (loaded === undefined) return 0;
    if (value.id === b.LocalGetId) setup.delete(value.index);
    const load = b.getExpressionInfo(loaded) as b.LoadInfo;
    if (load.id !== b.LoadId || load.type !== b.v128 || load.bytes !== 16 || load.isAtomic) return 0;
    const row = local(load.ptr);
    if (row === undefined || row === dst) return 0;
    if (!offsets.has(row)) offsets.set(row, []);
    offsets.get(row)!.push(load.offset);
  }
  if (setup.size !== 0 || offsets.size !== 2 || [...offsets.values()].some(taps =>
      taps.length !== 2 || !taps.includes(0) || !taps.includes(box.bytes))) return 0;
  const rows = [...offsets.keys()];
  const cursors = new Set([dst, ...rows]);
  if (cursors.has(count) || cursors.has(saved)) return 0;
  for (const expr of body.slice(storeIndex + 1)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.isTee || !cursors.delete(set.index)) return 0;
    const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
    if (add.id !== b.BinaryId || add.op !== b.AddInt32 || local(add.left) !== set.index) return 0;
    const step = b.getExpressionInfo(add.right) as b.ConstInfo;
    if (step.id !== b.ConstId || step.value !== 16) return 0;
  }

  const i = m.i32, l = m.i64;
  const addr = (slot: number) => m.local.get(slot, b.i32);
  const wide = (slot: number) => l.extend_u(addr(slot));
  const span = raw._BinaryenFunctionAddVar(func, b.i64);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const end = (slot: number, halo: number) => l.add(wide(slot), l.add(m.local.get(span, b.i64), l.const(halo)));
  const inside = (slot: number, halo: number) => l.le_u(end(slot, halo), m.local.get(limit, b.i64));
  let valid = inside(dst, 0);
  for (const row of rows) {
    valid = i.and(valid, i.and(inside(row, box.bytes),
      i.or(i.le_u(addr(dst), addr(row)), l.le_u(end(row, box.bytes), wide(dst)))));
  }

  const slot = () => raw._BinaryenFunctionAddVar(func, b.v128);
  const left = slot(), right = slot();
  const averages = [slot(), slot()], parities = [slot(), slot()];
  const lane = box.bytes === 1 ? m.i8x16 : m.i16x8;
  const get = (slot: number) => m.local.get(slot, b.v128);
  const sample = (offset: number, bank: number) => [
    m.local.set(left, m.v128.load(offset, 1, addr(rows[0]))),
    m.local.set(right, m.v128.load(offset, 1, addr(rows[1]))),
    m.local.set(averages[bank], lane.avgr_u(get(left), get(right))),
    m.local.set(parities[bank], m.v128.xor(get(left), get(right))),
  ];
  const shuffle = Array.from({ length: 16 }, (_, j) => j + box.bytes);
  const window = (slots: number[], bank: number) => m.i8x16.shuffle(get(slots[bank]), get(slots[1 - bank]), shuffle);
  const steps: number[] = [];
  for (let j = 0; j < width; ++j) {
    const bank = j & 1;
    steps.push(...sample((j + 1) * 16, 1 - bank));
    const adjacent = slot();
    const average = lane.avgr_u(get(averages[bank]), m.local.tee(adjacent, window(averages, bank), b.v128));
    const innerOdd = m.v128.or(get(parities[bank]), window(parities, bank));
    const correction = m.v128.and(m.v128.and(innerOdd, m.v128.xor(get(averages[bank]), get(adjacent))),
      lane.splat(i.const(1)));
    steps.push(m.v128.store(j * 16, store.align, addr(dst), lane.sub(average, correction)));
  }
  const label = name + "-as-simd-box-rows";
  const groups = i.shr_u(i.sub(addr(count), i.const(1)), i.const(Math.log2(width)));
  // Leave at least one complete original iteration. The lookahead then
  // reads at most the last vector in the span and the tail refreshes
  // the vector locals, even if they are live after the original loop.
  return m.if(i.ge_u(addr(count), i.const(minimum)), m.block(null, [
    m.local.set(span, l.shl(wide(count), l.const(4))),
    m.local.set(limit, l.shl(l.extend_u(m.memory.size()), l.const(16))),
    m.if(valid, m.block(null, [
      m.local.set(saved, groups),
      m.local.set(count, i.sub(addr(count), i.shl(addr(saved), i.const(Math.log2(width))))),
      ...sample(0, 0),
      m.loop(label, m.block(null, [
        ...steps,
        ...[dst, ...rows].map(cursor => m.local.set(cursor, i.add(addr(cursor), i.const(width * 16)))),
        m.br(label, m.local.tee(saved, i.sub(addr(saved), i.const(1)), b.i32)),
      ])),
    ])),
  ]));
}
