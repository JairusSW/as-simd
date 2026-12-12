import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const extremaWidth = new Map([
  [b.MinSVecI8x16, 1], [b.MinUVecI8x16, 1], [b.MaxSVecI8x16, 1], [b.MaxUVecI8x16, 1],
  [b.MinSVecI16x8, 2], [b.MinUVecI16x8, 2], [b.MaxSVecI16x8, 2], [b.MaxUVecI16x8, 2],
  [b.MinSVecI32x4, 4], [b.MinUVecI32x4, 4], [b.MaxSVecI32x4, 4], [b.MaxUVecI32x4, 4],
]);

export function nativeWindowSchedule() {
  const setting = process.env["AS_SIMD_NATIVE_WINDOWS"];
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  const profile =
    (target === "x64" && (engine === "v8" || engine === "wago")) ||
    (target === "arm64" && (!engine || engine === "v8" || engine === "jsc" || engine === "wago"));
  const adaptive = setting === "adaptive" || (setting === undefined && target === "arm64" && engine === "jsc");
  const layout = setting === "adaptive" ? "roll4" : setting ?? (profile ? "roll4" : "");
  if (setting !== undefined && !["roll2", "roll4", "roll8", "reload4", "reload8", "overlap", "zero",
    "pairs4", "pairs8", "pairs-overlap", "tree2", "tree4", "tree-load4",
    "rows-roll2", "rows-roll4", "rows-roll8", "rows-pairs4",
    "rows-tree2", "rows-tree4", "rows-tree-load4"].includes(layout)) return;
  const requested = Number(process.env["AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS"]);
  const minimumOverride = [8, 16, 32, 64, 256].includes(requested) ? requested : undefined;
  const wide = setting === undefined && (target === undefined || target === "arm64" || target === "x64")
    ? {
      layout: target === "arm64" && engine === "wago" ? "tree2" : "tree-load4",
      taps: target === "arm64" || (target === "x64" && (engine === "v8" || engine === "wago")) ? 5 : 7,
      minimum: minimumOverride ?? 64,
    } : undefined;
  if (!layout && !wide) return;
  const cutoff = setting === undefined || setting === "adaptive"
    ? (target === "x64" && engine === "wago" ? 256 : 64) : 8;
  let rowLayout: string | undefined;
  if (setting === undefined) {
    if ((engine === "v8" && (target === "arm64" || target === "x64")) ||
        (target === "arm64" && engine === "jsc")) rowLayout = "rows-roll4";
    if (target === "arm64" && engine === "wago") rowLayout = "rows-roll2";
  }
  return {
    layout, minimum: minimumOverride ?? cutoff,
    adaptive, wide, rowLayout,
  };
}

/** Double the covered interval at each level, retaining the halo between groups. */
function separableExtrema(
  m: b.Module, slot: () => number, combine: (a: number, d: number) => number,
  column: (offset: number) => number, dst: number, width: number, taps: number, laneBytes: number, seeded: boolean,
) {
  const sizes = [taps];
  while (sizes[0] > (seeded ? 2 : 1)) sizes.unshift(Math.ceil(sizes[0] / 2));
  const shifts = sizes.slice(1).map((size, i) => (size - sizes[i]) * laneBytes);
  const halo = shifts.length;
  const slots = shifts.map((_, level) => Array.from({ length: width + halo - level }, slot));
  const vector = (level: number, i: number) => m.local.get(slots[level][i], b.v128);
  const reduced = (level: number, i: number) => {
    const shift = shifts[level];
    const a = vector(level, i);
    const b = vector(level, i + 1);
    return combine(a, shift === 16 ? b :
      m.i8x16.shuffle(vector(level, i), b, Array.from({ length: 16 }, (_, j) => j + shift)));
  };
  const value = (level: number, i: number) => {
    if (level) return reduced(level - 1, i);
    const offset = i * 16;
    return seeded ? combine(column(offset), column(offset + laneBytes)) : column(offset);
  };
  const seed: number[] = [];
  const steps: number[] = [];
  for (const [level, locals] of slots.entries()) {
    const carry = halo - level;
    for (let i = 0; i < locals.length; i++) {
      const list = i < carry ? seed : steps;
      list.push(m.local.set(locals[i], value(level, i)));
    }
  }
  for (let i = 0; i < width; i++)
    steps.push(m.v128.store(i * 16, 1, m.local.get(dst, b.i32), reduced(halo - 1, i)));
  for (const [level, locals] of slots.entries())
    for (let i = 0; i < halo - level; i++)
      steps.push(m.local.set(locals[i], vector(level, width + i)));
  return { seed, steps, needed: width + halo };
}

/** Reuse 16-byte-spaced vector loads across adjacent windows. */
export function reuseNativeWindows(
  m: b.Module,
  func: number,
  body: readonly number[],
  count: number,
  saved: number,
  loopName: string,
  schedule: NonNullable<ReturnType<typeof nativeWindowSchedule>>,
): number {
  if (schedule.rowLayout) {
    const fast = reuseNativeWindows(m, func, body, count, saved, loopName,
      { ...schedule, layout: schedule.rowLayout, rowLayout: undefined, adaptive: false, wide: undefined });
    if (fast) return fast;
  }
  const rows = schedule.layout.startsWith("rows-");
  const rectangular = schedule.layout.startsWith("rows-tree");
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
      body.length < 2 || body.length > (rectangular ? 7 : rows ? 6 : 4)) return 0;
  const store = as<b.StoreInfo>(body[0], b.StoreId);
  if (!store || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const dst = local(store.ptr);
  const outer = as<b.BinaryInfo>(store.value, b.BinaryId);
  if (dst === undefined || !outer) return 0;
  let { layout, minimum } = schedule;
  if (rows) layout = layout.slice("rows-".length);

  const maxTaps = rectangular ? 45 : rows ? 12 : layout.startsWith("tree") || schedule.wide ? 9 : 3;
  const inputs: b.LoadInfo[] = [];
  function read(expr: number, depth: number): boolean {
    const load = as<b.LoadInfo>(expr, b.LoadId);
    if (load) {
      if (load.isAtomic || load.bytes !== 16 || load.type !== b.v128 || inputs.length >= maxTaps) return false;
      inputs.push(load);
      return true;
    }
    const op = as<b.BinaryInfo>(expr, b.BinaryId);
    return !!op && op.op === outer!.op && depth < maxTaps - 1 &&
      read(op.left, depth + 1) && read(op.right, depth + 1);
  }
  if (!read(store.value, 0) || inputs.length < 3) return 0;
  if (schedule.wide && inputs.length >= schedule.wide.taps) {
    layout = schedule.wide.layout;
    minimum = schedule.wide.minimum;
  }
  if (!layout) return 0;
  const paired = layout.startsWith("pairs");
  const tree = layout.startsWith("tree");
  const laneBytes = paired || tree || rows ? extremaWidth.get(outer.op) : 1;
  if (!laneBytes || (!rows && !tree && inputs.length !== 3) ||
      (!rows && !paired && !tree && ![b.MaxUVecI8x16, b.MinUVecI8x16, b.XorVec128].includes(outer.op))) return 0;
  const offsets = new Map<number, number[]>();
  const rowAliases = new Map<number, number>();
  for (const input of inputs) {
    const tee = rows ? as<b.LocalSetInfo>(input.ptr, b.LocalSetId) : undefined;
    let source = local(input.ptr);
    if (tee?.isTee) {
      source = local(tee.value);
      if (source === undefined || rowAliases.has(source) || rowAliases.has(tee.index) ||
          offsets.has(tee.index) || tee.index === source || tee.index === dst ||
          tee.index === count || tee.index === saved) return 0;
      // The inliner can cache a row pointer in the first load's address.
      // The original tail always executes and refreshes these scratch locals.
      rowAliases.set(tee.index, source);
    } else if (source !== undefined) {
      source = rowAliases.get(source) ?? source;
    }
    if (source === undefined) return 0;
    if (!offsets.has(source)) offsets.set(source, []);
    offsets.get(source)!.push(input.offset);
  }
  const sources = [...offsets.keys()];
  const taps = rectangular ? offsets.get(sources[0])!.length : rows ? 3 : inputs.length;
  if ((rectangular && (taps < 4 || taps > 9)) ||
      (rows ? sources.length < 2 || sources.length > (rectangular ? 5 : 4) : sources.length !== 1) ||
      [...offsets.values()].some(row => row.length !== taps ||
        row.sort((a, d) => a - d).some((x, i) => x !== i * laneBytes))) return 0;
  const src = sources[0];

  const cursors = new Set<number>();
  for (const expr of body.slice(1)) {
    const set = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (!set || set.isTee || set.index === count || set.index === saved ||
        cursors.has(set.index)) return 0;
    const add = as<b.BinaryInfo>(set.value, b.BinaryId);
    if (add?.op !== b.AddInt32 || local(add.left) !== set.index ||
        as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return 0;
    cursors.add(set.index);
  }
  if (!cursors.has(dst) || sources.some(source => !cursors.has(source)) ||
      [...rowAliases.keys()].some(alias => cursors.has(alias))) return 0;

  if (!tree && schedule.adaptive && outer.op !== b.XorVec128) {
    const withinRange = m.i32.le_u(
      m.i32.sub(m.local.get(count, b.i32), m.i32.const(256)), m.i32.const(8192 - 256),
    );
    const pairs = reuseNativeWindows(m, func, body, count, saved, loopName + "-pairs",
      { layout: "pairs4", minimum, adaptive: false, wide: undefined, rowLayout: undefined });
    const rolling = reuseNativeWindows(m, func, body, count, saved, loopName,
      { ...schedule, adaptive: false, wide: undefined });
    return pairs && rolling ? m.if(withinRange, pairs, rolling) : 0;
  }

  // min/max are idempotent: f(a, b, c) = f(f(a, b), f(b, c)).
  // Retaining adjacent pairs removes one shuffle from each output.
  const provisionalBytes = layout === "pairs-overlap" ? laneBytes : layout === "overlap" || layout === "zero" ? 2 : 0;
  const width = provisionalBytes ? 16 / provisionalBytes - 1 :
    layout.endsWith("8") ? 8 : layout.endsWith("4") ? 4 : 2;
  const rolling = layout.startsWith("roll") || (paired && !provisionalBytes);
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(func: number, type: number): number;
    _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const at = (n: number) => m.local.get(n, b.i32);
  const c = (n: number) => m.i32.const(n);
  const span = slot(b.i64);
  const limit = slot(b.i64);
  const end = (p: number, extra: number) => m.i64.add(
    m.i64.extend_u(at(p)), m.i64.add(m.local.get(span, b.i64), m.i64.const(extra)));
  const fits = (p: number, extra: number) => m.i64.le_u(end(p, extra), m.local.get(limit, b.i64));
  // An overlapping store writes two provisional bytes. Leave them behind the
  // next load or require the whole output to start after the input.
  const tapBytes = laneBytes * (taps - 1);
  const nonInterfering = (source: number) => m.i32.or(
    provisionalBytes ? m.i64.le_u(
      m.i64.add(m.i64.extend_u(at(dst)), m.i64.const(provisionalBytes)), m.i64.extend_u(at(source)),
    ) : m.i32.le_u(at(dst), at(source)),
    m.i64.le_u(end(source, tapBytes), m.i64.extend_u(at(dst))),
  );
  const safe = sources.slice(1).reduce((guard, source) => m.i32.and(guard,
    m.i32.and(fits(source, tapBytes), nonInterfering(source))),
  m.i32.and(
    m.i32.and(fits(src, tapBytes), fits(dst, 0)), nonInterfering(src),
  ));
  const combine = (a: number, d: number) => raw._BinaryenBinary(m.ptr, outer.op, a, d);
  // Integer extrema commute. Reduce each vertical column once before
  // assembling the horizontal windows, including the carried vectors.
  const column = (offset: number) => {
    let vectors = sources.map(source => m.v128.load(offset, 1, at(source)));
    if (!rectangular) return vectors.reduce(combine);
    // Independent pairs shorten the dependency chain for taller windows.
    while (vectors.length > 1) {
      const next: number[] = [];
      for (let i = 0; i < vectors.length; i += 2)
        next.push(i + 1 < vectors.length ? combine(vectors[i], vectors[i + 1]) : vectors[i]);
      vectors = next;
    }
    return vectors[0];
  };
  const label = loopName + "-as-simd-native-windows";
  const finish = (steps: number[], seed: number[], needed: number) => {
    for (const cursor of cursors)
      steps.push(m.local.set(cursor, m.i32.add(at(cursor), c(width * 16))));
    steps.push(m.local.set(count, m.i32.sub(at(count), c(width))));
    steps.push(m.br(label, m.i32.gt_u(at(count), c(needed - 1))));
    const loop = m.loop(label, m.block(null, steps));
    return m.if(m.i32.ge_u(at(count), c(Math.max(minimum, needed))), m.block(null, [
      m.local.set(span, m.i64.shl(m.i64.extend_u(at(count)), m.i64.const(4))),
      m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
      m.if(safe, seed.length ? m.block(null, [...seed, loop]) : loop),
    ]));
  };
  if (tree) {
    const { steps, seed, needed } = separableExtrema(
      m, () => slot(b.v128), combine, column, dst, width, taps, laneBytes, layout === "tree-load4",
    );
    return finish(steps, seed, needed);
  }
  const masks = [laneBytes, tapBytes].map(shift => Array.from({ length: 16 }, (_, i) => i + shift));
  const vectors = Array.from({ length: provisionalBytes ? 1 : width + 1 }, () => slot(b.v128));
  const vector = (i: number) => m.local.get(vectors[i], b.v128);
  const inputAt = (offset: number) => {
    const first = column(offset);
    return paired ? combine(first, column(offset + laneBytes)) : first;
  };
  const load = (i: number) => m.local.set(vectors[i], inputAt(i * 16));
  const output = (offset: number, first: () => number, second: () => number) => {
    const adjacent = combine(first(), m.i8x16.shuffle(first(), second(), masks[0]));
    const result = paired ? adjacent : combine(adjacent, m.i8x16.shuffle(first(), second(), masks[1]));
    return m.v128.store(offset, 1, at(dst), result);
  };
  const steps: number[] = [];
  if (provisionalBytes) {
    // Follow the provisional bytes with a store that overwrites them.
    // A full group advances by a multiple of the original vector width.
    const input = () => vector(0);
    const fill = layout === "zero" ? () => m.v128.const(Array(16).fill(0)) : input;
    for (let offset = 0; offset < width * 16; offset += 16 - provisionalBytes) {
      steps.push(m.local.set(vectors[0], inputAt(offset)));
      steps.push(output(offset, input, fill));
    }
  } else {
    for (let i = rolling ? 1 : 0; i < vectors.length; i++) steps.push(load(i));
    for (let i = 0; i < width; i++) steps.push(output(i * 16, () => vector(i), () => vector(i + 1)));
  }
  if (rolling) steps.push(m.local.set(vectors[0], vector(width)));
  // Keep at least one original iteration so the last two bytes never require
  // a speculative full-vector load beyond the source span.
  return finish(steps, rolling ? [load(0)] : [], width + 1);
}
