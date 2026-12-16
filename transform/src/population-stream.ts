import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { populationInput, populationLanes } from "./map-fusion.js";
import { LocalReadCounts } from "./mixed-lanes.js";
import { simdTarget } from "./target.js";

type Input =
  | { load: b.LoadInfo; cursor: number }
  | { op: number; left: Input; right: Input };
type PopulationSchedule = "simd" | "gp" | "mixed" | "arm64-wago" | "x64-v8";
type PopulationStoreSchedule = PopulationSchedule | "words" | "mixed-words" | "staged-words";
type PopulationProfiles = Readonly<Record<string, Readonly<Record<string, PopulationSchedule>>>>;
const profiles: PopulationProfiles = {
  arm64: { v8: "simd", jsc: "simd", wago: "arm64-wago" },
  x64: { v8: "x64-v8", jsc: "gp", wago: "gp" },
};
const storeProfiles: PopulationProfiles = {
  arm64: { v8: "simd", jsc: "simd", wago: "simd" },
  x64: { v8: "mixed", jsc: "mixed", wago: "simd" },
};

function selectSchedule(speedBuild: boolean, variable: string, profiles: PopulationProfiles): PopulationSchedule | undefined {
  if (!speedBuild) return;
  const setting = process.env[variable];
  if (setting === "simd" || setting === "gp" || setting === "mixed") return setting;
  if (setting !== undefined) return;
  return profiles[simdTarget() ?? ""]?.[process.env["AS_SIMD_ENGINE"] ?? ""];
}

export function populationSchedule(speedBuild: boolean): PopulationSchedule | undefined {
  return selectSchedule(speedBuild, "AS_SIMD_POPULATION_STREAM", profiles);
}

export function populationStoreSchedule(speedBuild: boolean): PopulationStoreSchedule | undefined {
  const setting = process.env["AS_SIMD_POPULATION_STORES"];
  if (speedBuild && (setting === "words" || setting === "mixed-words" || setting === "staged-words"))
    return setting;
  return selectSchedule(speedBuild, "AS_SIMD_POPULATION_STORES", storeProfiles);
}

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

const wordOps = new Map([
  [b.AndVec128, b.AndInt64], [b.AndNotVec128, b.AndInt64],
  [b.OrVec128, b.OrInt64], [b.XorVec128, b.XorInt64],
]);

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

/** Batch a two-lane population sum, optionally forwarding the vector
 * from an ordered store before updating its count. */
export function batchPopulationStream(m: b.Module, func: number, body: readonly number[], counter: number, saved: number,
  label: string, schedule: PopulationSchedule | undefined, storeSchedule?: PopulationStoreSchedule): number {
  if (body.length < 2 || body.length > 6 || !m.hasMemory() || m.getMemoryInfo().shared ||
      (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything))) return 0;
  const capture = as<b.LocalSetInfo>(body[0], b.LocalSetId);
  const storeFirst = as<b.StoreInfo>(body[0], b.StoreId);
  const storeAfterCapture = capture && as<b.StoreInfo>(body[1], b.StoreId);
  const store = storeFirst || storeAfterCapture;
  const selected = store ? storeSchedule : schedule;
  if (!selected) return 0;
  const updateIndex = store ? storeFirst ? 1 : 2 : 0;
  const update = as<b.LocalSetInfo>(body[updateIndex], b.LocalSetId);
  if (!update || update.isTee || update.index === counter || update.index === saved) return 0;
  const add = binary(update.value, b.AddInt32);
  const delta = add && (local(add.left) === update.index ? add.right : local(add.right) === update.index ? add.left : 0);
  if (!delta) return 0;
  let useCounts: LocalReadCounts | undefined;
  const closed = (index: number, count: number) => {
    if (!useCounts) {
      useCounts = new LocalReadCounts(m);
      useCounts.scan(func);
    }
    return useCounts.complete && useCounts.counts.get(index) === count;
  };
  let input: number | undefined;
  let destination: number | undefined;
  if (store) {
    destination = local(store.ptr);
    if (destination === undefined || store.isAtomic || store.bytes !== 16 ||
        (store.offset >>> 0) > 0xffffffbf) return 0;
    const set = storeFirst ? as<b.LocalSetInfo>(store.value, b.LocalSetId) : capture;
    const read = as<b.LocalGetInfo>(store.value, b.LocalGetId);
    if (!set || b.getExpressionType(set.value) !== b.v128) return 0;
    if (storeFirst ? !set.isTee : set.isTee || read?.index !== set.index) return 0;
    const lanes = populationLanes(delta);
    if (!lanes || !lanes.every(lane => as<b.LocalGetInfo>(lane.vec, b.LocalGetId)?.index === set.index) ||
        !closed(set.index, storeFirst ? 2 : 3)) return 0;
    input = set.value;
  } else input = populationInput(delta, (_, reads) => {
    return [...reads].every(([index, count]) => closed(index, count));
  });
  if (!input) return 0;
  const cursors = new Map<number, number>();
  const inputStarts = new Map<number, number>();
  for (const expr of body.slice(updateIndex + 1)) {
    const step = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (!step || step.isTee || [update.index, counter, saved].includes(step.index) || cursors.has(step.index)) return 0;
    const next = binary(step.value, b.AddInt32);
    if (!next || local(next.left) !== step.index || !constant(next.right, 16)) return 0;
    cursors.set(step.index, -1);
  }
  if (store && destination !== undefined) {
    if (!cursors.has(destination)) return 0;
    cursors.set(destination, store.offset >>> 0);
  }
  let budget = 24;
  function read(expr: number): Input | undefined {
    if (--budget < 0) return;
    const load = as<b.LoadInfo>(expr, b.LoadId);
    if (load) {
      const cursor = local(load.ptr);
      if (cursor === undefined || !cursors.has(cursor) || load.type !== b.v128 || load.bytes !== 16 ||
          load.isAtomic || (load.offset >>> 0) > 0xffffffbf) return;
      const offset = load.offset >>> 0;
      cursors.set(cursor, Math.max(cursors.get(cursor)!, offset));
      if (selected === "staged-words") inputStarts.set(cursor, Math.min(inputStarts.get(cursor) ?? offset, offset));
      return { load, cursor };
    }
    const pair = as<b.BinaryInfo>(expr, b.BinaryId);
    if (!pair || !wordOps.has(pair.op)) return;
    const left = read(pair.left), right = read(pair.right);
    return left && right ? { op: pair.op, left, right } : undefined;
  }
  const tree = read(input);
  if (!tree || [...cursors.values()].includes(-1)) return 0;
  const single = "load" in tree;
  const mode = selected === "arm64-wago" ? (single ? "mixed" : "simd") :
    selected === "x64-v8" ? (single ? "gp" : "mixed") : selected;
  const get = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const zero = () => m.v128.const(Array(16).fill(0));
  const vector = mode !== "gp" && mode !== "words", words = mode !== "simd";
  const scalarStores = mode === "words" || mode === "mixed-words" || mode === "staged-words";
  const batches = vector ? 31 : 1;
  const width = 4, blocks = batches * width, bytes = width * 16;
  const accumulator = update.index;

  function emit(input: Input, offset: number, half?: 0 | 8): number {
    if ("load" in input) {
      const absolute = (input.load.offset >>> 0) + offset;
      const ptr = get(input.cursor);
      return half === undefined ? m.v128.load(absolute, input.load.align, ptr)
        : m.i64.load(absolute + half, Math.min(input.load.align, 8), ptr);
    }
    const left = emit(input.left, offset, half), right = emit(input.right, offset, half);
    if (half === undefined) return raw._BinaryenBinary(m.ptr, input.op, left, right);
    const other = input.op === b.AndNotVec128 ? m.i64.xor(right, m.i64.const(-1)) : right;
    return raw._BinaryenBinary(m.ptr, wordOps.get(input.op)!, left, other);
  }
  const banks = Array.from({ length: vector ? words ? 2 : 4 : 0 }, () => slot(b.v128));
  const totals = Array.from({ length: words ? 2 : 0 }, () => slot(b.i32));
  const mapped = store && (vector || !scalarStores) ? slot(b.v128) : undefined;
  const steps = scalarStores && store && destination !== undefined ? wordStores(store, destination, tree) :
    Array.from({ length: width }, (_, index) => {
      const offset = index * 16;
      const effects = store && destination !== undefined && mapped !== undefined
        ? [m.v128.store((store.offset >>> 0) + offset, store.align, get(destination),
          m.local.tee(mapped, emit(tree, offset), b.v128))]
        : [];
      if (vector && (!words || index % 2 === 0)) {
        const bank = banks[words ? index >>> 1 : index];
        const value = mapped === undefined ? emit(tree, offset) : vec(mapped);
        return [...effects, m.local.set(bank, m.i8x16.add(vec(bank), m.i8x16.popcnt(value)))];
      }
      const word = (half: 0 | 8) => m.i32.wrap(m.i64.popcnt(mapped === undefined ?
        emit(tree, offset, half) : m.i64x2.extract_lane(vec(mapped), half >>> 3)));
      const bank = totals[words && vector ? index >>> 1 : index & 1];
      return [...effects, m.local.set(bank, m.i32.add(get(bank), m.i32.add(word(0), word(8))))];
    }).flat();
  function wordStores(store: b.StoreInfo, dst: number, input: Input): number[] {
    const halves = [slot(b.i64), slot(b.i64)];
    const readHalf = (lane: number) => m.local.get(halves[lane], b.i64);
    const slices = Array.from({ length: width }, (_, index) => {
      const offset = index * 16;
      const address = (store.offset >>> 0) + offset;
      if (vector && index % 2 === 0) {
        const bank = banks[index >>> 1];
        return {
          prepare: [m.local.set(mapped!, emit(input, offset))],
          write: [m.v128.store(address, store.align, get(dst), vec(mapped!))],
          count: [m.local.set(bank, m.i8x16.add(vec(bank), m.i8x16.popcnt(vec(mapped!))))],
        };
      }
      // Snapshot both halves before any store can affect either input.
      const offsets = [0, 8] as const;
      return {
        prepare: offsets.map((half, lane) => m.local.set(halves[lane], emit(input, offset, half))),
        write: offsets.map((half, lane) => m.i64.store(address + half, Math.min(store.align, 8), get(dst), readHalf(lane))),
        count: totals.map((bank, lane) => m.local.set(bank, m.i32.add(get(bank), m.i32.wrap(m.i64.popcnt(readHalf(lane)))))),
      };
    });
    if (mode !== "staged-words") return slices.flatMap(part => [...part.prepare, ...part.write, ...part.count]);
    const pair = (a: typeof slices[number], b: typeof slices[number]) =>
      [...a.prepare, ...b.prepare, ...a.write, ...b.write, ...a.count, ...b.count];
    return [...pair(slices[0], slices[1]), ...pair(slices[2], slices[3])];
  }
  const enough = () => m.i32.ge_u(get(counter), m.i32.const(blocks));
  const span = slot(b.i64), limit = slot(b.i64);
  const checks = [...cursors].map(([cursor, offset]) => m.i64.le_u(
    m.i64.add(m.i64.add(m.i64.extend_u(get(cursor)), m.i64.const(offset)), m.local.get(span, b.i64)),
    m.local.get(limit, b.i64),
  ));
  if (mode === "staged-words" && store && destination !== undefined) {
    const address = (index: number, offset: number) =>
      m.i64.add(m.i64.extend_u(get(index)), m.i64.const(offset));
    const output = () => address(destination, store.offset >>> 0);
    // The scalar input may move ahead of its preceding vector store.
    // Reject forward overlap, including unequal constant offsets.
    for (const [cursor, start] of inputStarts) {
      checks.push(m.i32.or(m.i64.le_u(output(), address(cursor, start)),
        m.i64.ge_u(output(), m.i64.add(address(cursor, cursors.get(cursor)!), m.local.get(span, b.i64)))));
    }
  }
  const advance = [...cursors.keys()].map(cursor =>
    m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(bytes))));
  const countDown = (index: number, count: number) => m.local.set(index, m.i32.sub(get(index), m.i32.const(count)));
  const loop = vector ? vectorLoop() : m.loop(label, m.block(null, [
    ...steps, ...advance, countDown(counter, width), m.br(label, enough()),
  ]));
  function vectorLoop(): number {
    const remaining = slot(b.i32), scratch = slot(b.v128);
    const inner = label + "-batch";
    const halves = banks.map(bank => m.i16x8.extadd_pairwise_i8x16_u(vec(bank)))
      .reduce((a, b) => m.i16x8.add(a, b));
    const sum = m.i32x4.extadd_pairwise_i16x8_u(halves);
    const lo = (index: number) => m.i32x4.extract_lane(index === 0 ? m.local.tee(scratch, sum, b.v128) : vec(scratch), index);
    const subtotal = m.i32.add(m.i32.add(lo(0), lo(1)), m.i32.add(lo(2), lo(3)));
    // One byte receives at most 31 counts of eight. Widen before combining banks.
    return m.loop(label, m.block(null, [
      ...banks.map(bank => m.local.set(bank, zero())),
      m.local.set(remaining, m.i32.const(batches)),
      m.loop(inner, m.block(null, [...steps, ...advance, countDown(remaining, 1), m.br(inner, get(remaining))])),
      m.local.set(accumulator, m.i32.add(get(accumulator), subtotal)),
      countDown(counter, blocks),
      m.br(label, enough()),
    ]));
  }
  return m.if(enough(), m.block(null, [
    m.local.set(span, m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(checks.reduce((a, b) => m.i32.and(a, b)), m.block(null, [
      ...totals.map(bank => m.local.set(bank, m.i32.const(0))),
      loop,
      ...totals.map(bank => m.local.set(accumulator, m.i32.add(get(accumulator), get(bank)))),
    ])),
  ]));
}
