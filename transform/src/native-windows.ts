import b from "assemblyscript/binaryen";
import { boxSumResult, boxSumWidth, factorBoxWeights, groupBoxRows, groupedBoxSumsEnabled, portableBoxSums, scheduleBoxSum, scheduleGroupedBox, scheduleSeparableBox } from "./box-sums.js";
import { integerSplat } from "./integer-splat.js";
import { portableProfile, simdTarget } from "./target.js";
import { windowShifts } from "./window-intervals.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const extremaWidth = new Map([
  [b.MinSVecI8x16, 1], [b.MinUVecI8x16, 1], [b.MaxSVecI8x16, 1], [b.MaxUVecI8x16, 1],
  [b.MinSVecI16x8, 2], [b.MinUVecI16x8, 2], [b.MaxSVecI16x8, 2], [b.MaxUVecI16x8, 2],
  [b.MinSVecI32x4, 4], [b.MinUVecI32x4, 4], [b.MaxSVecI32x4, 4], [b.MaxUVecI32x4, 4],
]);
const gradientOps = new Map([
  [b.SubVecI8x16, [[b.MaxUVecI8x16, b.MinUVecI8x16], [b.MaxSVecI8x16, b.MinSVecI8x16]]],
  [b.SubVecI16x8, [[b.MaxUVecI16x8, b.MinUVecI16x8], [b.MaxSVecI16x8, b.MinSVecI16x8]]],
  [b.SubVecI32x4, [[b.MaxUVecI32x4, b.MinUVecI32x4], [b.MaxSVecI32x4, b.MinSVecI32x4]]],
]);

type WindowLoad = { source: number; offset: number };

const byteMaskComparisons = new Map([
  [b.GtUVecI8x16, b.LtUVecI8x16], [b.GeUVecI8x16, b.LeUVecI8x16],
  [b.LtUVecI8x16, b.GtUVecI8x16], [b.LeUVecI8x16, b.GeUVecI8x16],
  [b.GtSVecI8x16, b.LtSVecI8x16], [b.GeSVecI8x16, b.LeSVecI8x16],
  [b.LtSVecI8x16, b.GtSVecI8x16], [b.LeSVecI8x16, b.GeSVecI8x16],
]);
const signedByteComparisons = new Set([b.GtSVecI8x16, b.GeSVecI8x16, b.LtSVecI8x16, b.LeSVecI8x16]);

type MaskBound = { literal: number } | { local: number };

function maskBound(m: b.Module, expr: number, runtime: boolean): MaskBound | undefined {
  const literal = integerSplat(m, expr, 8);
  if (literal !== undefined) return { literal };
  const splat = runtime && as<b.UnaryInfo>(expr, b.UnaryId);
  const index = splat && splat.op === b.SplatVecI8x16 ? local(splat.value) : undefined;
  return index === undefined ? undefined : { local: index };
}

function maskComparison(expr: number, boundOf: (value: number) => MaskBound | undefined) {
  const op = as<b.BinaryInfo>(expr, b.BinaryId);
  if (!op || !byteMaskComparisons.has(op.op)) return;
  const right = boundOf(op.right);
  if (right) return { op: op.op, bound: right, input: op.left };
  const left = boundOf(op.left);
  return left === undefined ? undefined : { op: byteMaskComparisons.get(op.op)!, bound: left, input: op.right };
}

type BinaryMask = { op: number; bound: MaskBound; combine: number; input: number; leaves?: number[] };

function binaryWindow(m: b.Module, expr: number, outer: b.BinaryInfo, runtime: boolean, maxLeaves: number,
  sharedBounds: boolean): BinaryMask | undefined {
  const broadcasts = new Map<number, MaskBound>();
  function boundOf(value: number, depth = 0): MaskBound | undefined {
    if (depth > 16) return;
    if (sharedBounds) {
      const ref = local(value);
      if (ref !== undefined) return broadcasts.get(ref);
      const tee = as<b.LocalSetInfo>(value, b.LocalSetId);
      if (tee?.isTee) {
        if (broadcasts.has(tee.index)) return;
        const bound = boundOf(tee.value, depth + 1);
        if (bound && !broadcasts.has(tee.index)) broadcasts.set(tee.index, bound);
        else return;
        return bound;
      }
    }
    return maskBound(m, value, runtime);
  }
  if (outer.op === b.OrVec128 || outer.op === b.AndVec128) {
    let predicate: ReturnType<typeof maskComparison>;
    const leaves: number[] = [];
    function visit(x: number, depth: number): boolean {
      if (depth >= maxLeaves || leaves.length >= maxLeaves) return false;
      const pair = as<b.BinaryInfo>(x, b.BinaryId);
      if (pair?.op === outer.op) return visit(pair.left, depth + 1) && visit(pair.right, depth + 1);
      const comparison = maskComparison(x, boundOf);
      if (!comparison) return false;
      if (predicate) {
        const a = comparison.bound, b = predicate.bound;
        if (comparison.op !== predicate.op ||
            ("literal" in a ? !("literal" in b) || a.literal !== b.literal : !("local" in b) || a.local !== b.local))
          return false;
      }
      predicate = comparison;
      leaves.push(comparison.input);
      return true;
    }
    if (visit(expr, 0) && leaves.length >= 3 && predicate) return { ...predicate, combine: outer.op, leaves };
    return;
  }
  // Comparisons distribute over integer extrema. Also recognize code that
  // thresholds once after finding the minimum or maximum by hand.
  const predicate = maskComparison(expr, boundOf);
  if (!predicate) return;
  const extrema = as<b.BinaryInfo>(predicate.input, b.BinaryId);
  const signed = signedByteComparisons.has(predicate.op);
  const max = signed ? b.MaxSVecI8x16 : b.MaxUVecI8x16;
  const min = signed ? b.MinSVecI8x16 : b.MinUVecI8x16;
  if (!extrema || (extrema.op !== max && extrema.op !== min)) return;
  const increasing = predicate.op === b.GtUVecI8x16 || predicate.op === b.GeUVecI8x16 ||
    predicate.op === b.GtSVecI8x16 || predicate.op === b.GeSVecI8x16;
  return { ...predicate, combine: increasing === (extrema.op === max) ? b.OrVec128 : b.AndVec128 };
}

export function nativeBinaryWindowSchedule(speedBuild: boolean, override?: "tree4"): ReturnType<typeof nativeWindowSchedule> {
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  const native = process.env["AS_SIMD_NATIVE_WINDOWS"] !== "0";
  const tuned = native && target === "arm64";
  const x64Extrema = native && target === "x64" && engine === "v8";
  const preset = x64Extrema ? "tree4" : !tuned ? "" : engine === "wago" ? "roll4" :
    engine === "v8" || engine === "jsc" ? "stream4" : "";
  const option = process.env["AS_SIMD_NATIVE_BINARY_MORPHOLOGY"];
  const setting = override ?? option ?? preset;
  if (!speedBuild || !/^(?:(?:roll|stream|mask|packed)(?:2|4|8)|tree(?:2|4)|packed-pairs4)$/.test(setting)) return;
  const layout = setting.startsWith("stream") ? "roll-" + setting : setting;
  const wide = option === undefined && tuned && (engine === "v8" || engine === "jsc")
    ? { layout: "tree4", taps: 4, minimum: 8 } : undefined;
  return { layout: "binary-" + layout, minimum: 8, adaptive: false, wide,
    laneWindows: undefined, stridedEngine: undefined, rowLayouts: [], rowMinimum: 8,
    binaryExtremaOnly: override === undefined && option === undefined && x64Extrema, rectangularGradientRows: 5 };
}

export function nativeRuntimeMorphology(speedBuild: boolean) {
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  if (!speedBuild || (target !== "x64" && target !== "arm64") ||
      (engine !== "v8" && engine !== "jsc" && engine !== "wago") ||
      process.env["AS_SIMD_NATIVE_WINDOWS"] === "0" || process.env["AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY"] === "0" ||
      process.env["AS_SIMD_NATIVE_BINARY_MORPHOLOGY"] !== undefined) return;
  const schedule = nativeBinaryWindowSchedule(speedBuild, "tree4");
  const rectangular = process.env["AS_SIMD_NATIVE_RECTANGULAR_MASK"];
  const rows = rectangular ?? "tree4";
  if (schedule && (rows === "tree2" || rows === "tree4" || rows === "packed-pairs4"))
    schedule.rowLayouts.push("rows-binary-" + rows);
  return schedule && { schedule, packedWide: target === "x64" && engine === "jsc",
    packedRows: rectangular === undefined && target === "x64" ? engine : undefined };
}

export function nativeBoxSumSchedule(speedBuild: boolean): ReturnType<typeof nativeWindowSchedule> {
  const width = speedBuild && boxSumWidth();
  if (!width) return;
  return {
    layout: "rows-sum" + width, minimum: 64, adaptive: false, wide: undefined,
    laneWindows: undefined, stridedEngine: undefined, rowLayouts: [], rowMinimum: 64, binaryExtremaOnly: false,
    rectangularGradientRows: 5,
  };
}

function windowReader(rows: boolean, shared: boolean, reserved: Set<number>, sum: boolean) {
  const rowAliases = new Map<number, WindowLoad>();
  const tapConstants = new Map<number, number>();
  const usedSources = new Set<number>();
  const vectors = new Map<number, WindowLoad>();
  function readLoad(expr: number): WindowLoad | undefined {
    const ref = local(expr);
    if (ref !== undefined && vectors.has(ref)) return vectors.get(ref);
    const teeVector = shared ? as<b.LocalSetInfo>(expr, b.LocalSetId) : undefined;
    const load = as<b.LoadInfo>(teeVector?.isTee ? teeVector.value : expr, b.LoadId);
    if (!load || load.isAtomic || load.bytes !== 16 || load.type !== b.v128) return;
    const tee = rows ? as<b.LocalSetInfo>(load.ptr, b.LocalSetId) : undefined;
    let ptr = tee?.isTee ? tee.value : load.ptr;
    let displacement = 0;
    if (sum) {
      // The fast-path span check also proves these pointer steps do not wrap.
      const advance = as<b.BinaryInfo>(ptr, b.BinaryId);
      if (advance?.op === b.AddInt32 || advance?.op === b.SubInt32) {
        // Inlined row helpers can share a tap offset through an i32 tee.
        const scratch = as<b.LocalSetInfo>(advance.right, b.LocalSetId);
        const ref = local(advance.right);
        let immediate = as<b.ConstInfo>(advance.right, b.ConstId)?.value ??
          (ref === undefined ? undefined : tapConstants.get(ref));
        if (scratch?.isTee) {
          immediate = as<b.ConstInfo>(scratch.value, b.ConstId)?.value;
          if (typeof immediate !== "number" || reserved.has(scratch.index) ||
              usedSources.has(scratch.index) || rowAliases.has(scratch.index) || tapConstants.has(scratch.index)) return;
          tapConstants.set(scratch.index, immediate);
        }
        if (typeof immediate !== "number") return;
        displacement = advance.op === b.SubInt32 ? -immediate : immediate;
        if (displacement < 0 || displacement > 64) return;
        ptr = advance.left;
      }
    }
    let source = local(ptr);
    if (tee?.isTee) {
      if (source === undefined || rowAliases.has(source) || rowAliases.has(tee.index) ||
          usedSources.has(tee.index) || tapConstants.has(tee.index) || tee.index === source || reserved.has(tee.index)) return;
      // The original tail executes at least once and refreshes these scratch locals.
      rowAliases.set(tee.index, { source, offset: displacement });
    } else if (source !== undefined) {
      const alias = rowAliases.get(source);
      if (alias) {
        source = alias.source;
        displacement += alias.offset;
      }
    }
    if (source === undefined || tapConstants.has(source)) return;
    usedSources.add(source);
    const value = { source, offset: (load.offset >>> 0) + displacement };
    if (teeVector?.isTee) {
      if (vectors.has(teeVector.index)) return;
      vectors.set(teeVector.index, value);
    }
    return value;
  }
  return { readLoad, rowAliases, tapConstants };
}

export function nativeWindowSchedule(speedBuild: boolean) {
  const setting = process.env["AS_SIMD_NATIVE_WINDOWS"];
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  // Keep short portable loops on the ordinary path to limit the extra bounds
  // and overlap dispatch to spans of at least 64 KiB.
  const portableRoll = speedBuild && setting === undefined && portableProfile();
  const armWago = target === "arm64" && engine === "wago";
  const profile =
    portableRoll ||
    (target === "x64" && (engine === "v8" || engine === "wago")) ||
    (target === "arm64" && (!engine || engine === "v8" || engine === "jsc" || engine === "wago"));
  const adaptive = setting === "adaptive" || (setting === undefined && target === "arm64" && engine === "jsc");
  const layout = setting === "adaptive" ? "roll4" : setting ??
    (armWago ? "roll-stream4-index" : portableRoll ? "roll2" : profile ? "roll4" : "");
  const laneSetting = process.env["AS_SIMD_NATIVE_LANE_WINDOWS"];
  if (setting !== undefined && !["roll2", "roll4", "roll8", "reload4", "reload8", "overlap", "zero",
    "pairs4", "pairs8", "pairs-overlap", "tree2", "tree4", "tree-load4",
    "roll4-index", "roll-stream4-index", "roll-lanes-stream4-index",
    "pairs4-index", "pairs-stream4-index", "rows-roll-stream4-index",
    "rows-roll2", "rows-roll4", "rows-roll8", "rows-pairs4",
    "rows-tree1", "rows-tree1-chain", "rows-tree1-top", "rows-tree1-chain-top",
    "rows-tree2", "rows-tree4", "rows-tree-load4", "rows-tree1-chain-index", "rows-tree4-index",
    "rows-gradient2", "rows-gradient4", "rows-gradient8",
    "rows-gradient-tree4",
    "horizontal-gradient2", "horizontal-gradient4", "horizontal-gradient8",
    "horizontal-gradient-load4", "horizontal-gradient-load8", "horizontal-gradient-preload4",
    "horizontal-gradient-tree4",
    "rows-gradient-stream4", "rows-gradient-stream8"].includes(layout)) return;
  const requested = Number(process.env["AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS"]);
  const minimumOverride = [8, 16, 32, 64, 256].includes(requested) ||
    (layout === "horizontal-gradient-tree4" || layout === "rows-gradient-tree4") && requested === 4096 ? requested : undefined;
  const laneMinimum = minimumOverride ?? 4096;
  const laneWindows = speedBuild && setting === undefined && target === "arm64" && laneSetting !== "0"
    ? engine === "wago" || engine === "v8"
      ? { layout: "roll-lanes-stream4-index", minimum: laneMinimum, maximum: undefined }
      : engine === "jsc" && (laneSetting === undefined || laneSetting === "pairs-jsc")
        ? { layout: "pairs4", minimum: laneMinimum, maximum: 8192 } : undefined
    : undefined;
  const wide = setting === undefined && (target === undefined || target === "arm64" || target === "x64")
    ? {
      layout: armWago ? "tree2" : "tree-load4",
      taps: target === "arm64" || (target === "x64" && (engine === "v8" || engine === "wago")) ? 5 : 7,
      minimum: minimumOverride ?? 64,
    } : undefined;
  const stridedEngine = speedBuild && setting === undefined && target === "x64" &&
    process.env["AS_SIMD_NATIVE_STRIDED_WINDOWS"] === undefined &&
    (engine === "v8" || engine === "jsc" || engine === "wago") ? engine : undefined;
  if (!layout && !wide && !stridedEngine) return;
  const cutoff = setting === undefined || setting === "adaptive"
    ? (target === "x64" && engine === "wago" ? 256 : 64) : 8;
  const rowLayouts: string[] = [];
  if (setting === undefined && (target === "arm64" || target === "x64") &&
      (engine === "v8" || engine === "jsc" || engine === "wago")) {
    if (speedBuild) rowLayouts.push("rows-gradient-tree4");
    rowLayouts.push(armWago ? "rows-roll2" : "rows-roll4");
    if (target === "arm64" || engine === "v8" || engine === "jsc")
      rowLayouts.push(armWago ? "rows-tree4-index" : "rows-tree4");
    if (engine === "wago") rowLayouts.push("rows-gradient2");
    if (armWago && speedBuild) rowLayouts.push("horizontal-gradient4");
    if (target === "arm64" && engine === "v8" && speedBuild) rowLayouts.push("horizontal-gradient-preload4");
  }
  if (setting === undefined && speedBuild &&
      (target === "x64" && engine === "v8" || (target === "x64" || target === "arm64") && engine === "wago"))
    rowLayouts.unshift("horizontal-gradient-tree4");
  return {
    layout, minimum: minimumOverride ?? (portableRoll ? 4096 : cutoff),
    adaptive, wide, laneWindows, stridedEngine,
    rowLayouts, rowMinimum: minimumOverride ?? 64, binaryExtremaOnly: false,
    rectangularGradientRows: setting === undefined && target === "x64" && engine === "wago" ? 3 : 5,
  };
}

/** Double the covered interval at each level, retaining the halo between groups. */
function separableExtrema(
  m: b.Module, slot: () => number, combine: (a: number, d: number) => number,
  column: (offset: number) => number, destination: () => number, width: number, taps: number, tapStride: number, seeded: boolean,
) {
  const shifts = windowShifts(taps, tapStride, seeded ? 2 : 1);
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
    return seeded ? combine(column(offset), column(offset + tapStride)) : column(offset);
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
    steps.push(m.v128.store(i * 16, 1, destination(), reduced(halo - 1, i)));
  for (const [level, locals] of slots.entries())
    for (let i = 0; i < halo - level; i++)
      steps.push(m.local.set(locals[i], vector(level, width + i)));
  return { seed, steps, needed: width + halo };
}

/** Share the raw loads, then advance the lower and upper bounds independently. */
function separableGradient(
  m: b.Module, slot: () => number, combine: (kind: number, left: number, right: number) => number,
  extrema: readonly number[], subtract: number, rows: readonly number[],
  load: (row: number, offset: number) => number,
  destination: () => number, width: number, taps: number, tapStride: number,
) {
  // One vertical column already costs a load per row. Share its two
  // extrema before joining horizontal subwindows.
  const seedTaps = rows.length === 1 ? 3 : 1;
  const shifts = windowShifts(taps, tapStride, seedTaps);
  const halo = shifts.length;
  const masks = shifts.map(shift => Array.from({ length: 16 }, (_, lane) => lane + shift));
  const slots = shifts.map((_, level) =>
    Array.from({ length: width + halo - level }, () => [slot(), slot()]));
  const input = rows.flatMap(row =>
    Array.from({ length: seedTaps }, (_, tap) => ({ row, tap, local: slot() })));
  const get = (index: number) => m.local.get(index, b.v128);
  const reduce = (level: number, index: number) => extrema.map((kind, bound) => {
    const a = slots[level][index][bound];
    const b = slots[level][index + 1][bound];
    return combine(kind, get(a), m.i8x16.shuffle(get(a), get(b), masks[level]));
  });
  const seed: number[] = [];
  const steps: number[] = [];
  for (let i = 0; i < width + halo; i++) {
    const work = i < halo ? seed : steps;
    for (const { row, tap, local } of input)
      work.push(m.local.set(local, load(row, i * 16 + tap * tapStride)));
    for (const [bound, kind] of extrema.entries())
      work.push(m.local.set(slots[0][i][bound], input.map(({ local }) => get(local)).reduce((a, b) => combine(kind, a, b))));
    // Advance each level as soon as its right-hand input is available.
    // Only the right edge of each level survives to the next group.
    for (let level = 1; level < halo && level <= i; level++) {
      const index = i - level;
      const pair = reduce(level - 1, index);
      for (const [bound, local] of slots[level][index].entries()) work.push(m.local.set(local, pair[bound]));
    }
    if (i >= halo) {
      const [high, low] = reduce(halo - 1, i - halo);
      work.push(m.v128.store((i - halo) * 16, 1, destination(), combine(subtract, high, low)));
    }
  }
  for (const [level, vectors] of slots.entries()) for (let i = 0; i < halo - level; i++) {
    for (const [bound, local] of vectors[i].entries()) steps.push(m.local.set(local, get(vectors[width + i][bound])));
  }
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
  runtimeOnly?: { packedWide: boolean; packedRows?: string },
): number {
  for (const layout of schedule.rowLayouts) {
    const wideGradient = layout === "horizontal-gradient-tree4" || layout === "rows-gradient-tree4";
    const fast = reuseNativeWindows(m, func, body, count, saved, loopName,
      { ...schedule, layout, minimum: wideGradient ? 4096 : schedule.rowMinimum,
        rowLayouts: [], adaptive: false, wide: undefined,
        laneWindows: undefined, stridedEngine: undefined }, runtimeOnly);
    if (fast) return fast;
  }
  const rows = schedule.layout.startsWith("rows-");
  const rowMask = schedule.layout.startsWith("rows-binary-");
  const binary = rowMask || schedule.layout.startsWith("binary-");
  let packedMask = binary && schedule.layout.includes("binary-packed");
  const runtimeMask = !!runtimeOnly || packedMask || process.env["AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY"] === "1";
  const wideMask = packedMask || runtimeMask && schedule.layout.startsWith("binary-tree");
  const sum = schedule.layout.startsWith("rows-sum");
  const rectangularGradient = schedule.layout === "rows-gradient-tree4";
  const rectangular = rowMask || sum || rectangularGradient || schedule.layout.startsWith("rows-tree");
  const horizontalGradient = schedule.layout.startsWith("horizontal-gradient");
  const gradientTree = rectangularGradient || schedule.layout === "horizontal-gradient-tree4";
  const gradient = horizontalGradient || schedule.layout.startsWith("rows-gradient");
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      body.length < (rowMask ? 4 : 2) || body.length > (rectangular ? 7 : rows ? 6 : 4)) return 0;
  const store = as<b.StoreInfo>(body[0], b.StoreId);
  if (!store || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const dst = local(store.ptr);
  const sumResult = sum ? boxSumResult(m, store.value) : undefined;
  if (sum && !sumResult) return 0;
  const input = sumResult?.input ?? store.value;
  const outer = as<b.BinaryInfo>(input, b.BinaryId);
  if (dst === undefined || !outer) return 0;
  const mask = binary ? binaryWindow(m, store.value, outer, runtimeMask, rowMask ? 45 : wideMask ? 9 : 3, rowMask) : undefined;
  if (binary && (!mask || (schedule.binaryExtremaOnly && mask.leaves))) return 0;
  if (runtimeOnly && (!mask || (!rowMask && "literal" in mask.bound))) return 0;
  const extrema = gradient ? gradientOps.get(outer.op)?.find(([maximum, minimum]) =>
    as<b.BinaryInfo>(outer.left, b.BinaryId)?.op === maximum &&
    as<b.BinaryInfo>(outer.right, b.BinaryId)?.op === minimum) : undefined;
  if (gradient && !extrema) return 0;
  const operation = sumResult?.add ?? extrema?.[0] ?? mask?.combine ?? outer.op;
  if (rows && !rowMask && !sum && !extremaWidth.has(operation)) return 0;
  let { layout, minimum } = schedule;
  if (rows) layout = layout.slice("rows-".length);
  if (binary) layout = layout.slice("binary-".length);

  const maxTaps = sum ? 85 : rectangular ? 45 : rows ? 12 : wideMask ? 9 : binary ? 5 :
    gradientTree || layout.startsWith("tree") || schedule.wide ? 9 : 3;
  const { readLoad, rowAliases, tapConstants } = windowReader(rows, gradient, new Set(sum ? [dst, count] : [dst, count, saved]), sum);
  const tapWeights = new Map<number, Map<number, number>>();
  let sumBias = 0;
  function read(expr: number, kind: number, depth: number, inputs: WindowLoad[], weight = 1): boolean {
    const load = readLoad(expr);
    if (load) {
      if (inputs.length >= maxTaps) return false;
      if (sumResult) {
        const row = tapWeights.get(load.source) ?? new Map<number, number>();
        if (!weight || row.has(load.offset)) return false;
        row.set(load.offset, weight);
        tapWeights.set(load.source, row);
      }
      inputs.push(load);
      return true;
    }
    const op = as<b.BinaryInfo>(expr, b.BinaryId);
    if (sumResult) {
      const terms = sumResult.terms(expr);
      if (terms) {
        return depth < maxTaps - 1 && terms.every(([value, factor]) =>
          read(value, kind, depth + 1, inputs, sumResult.normalize(Math.imul(weight, factor))));
      }
      const bias = integerSplat(m, expr, sumResult.bits);
      if (bias === undefined) return false;
      sumBias = (sumBias + Math.imul(weight, bias)) >>> 0;
      return true;
    }
    return !!op && op.op === kind && depth < maxTaps - 1 &&
      read(op.left, kind, depth + 1, inputs) && read(op.right, kind, depth + 1, inputs);
  }
  const inputs: WindowLoad[] = [];
  if (mask) {
    if (mask.leaves) {
      for (const leaf of mask.leaves) {
        const load = readLoad(leaf);
        if (!load) return 0;
        inputs.push(load);
      }
    } else {
      if (!read(mask.input, (b.getExpressionInfo(mask.input) as b.BinaryInfo).op, 0, inputs)) return 0;
    }
    if (inputs.length < 3) return 0;
    if (inputs.length > 3 && !schedule.wide && !layout.startsWith("tree") && !layout.startsWith("mask") && !packedMask) return 0;
  } else if (!read(gradient ? outer.left : input, operation, 0, inputs) || inputs.length < 3) return 0;
  if (extrema) {
    const lower: WindowLoad[] = [];
    if (!read(outer.right, extrema[1], 0, lower) || lower.length !== inputs.length) return 0;
    const key = ({ source, offset }: WindowLoad) => source + ":" + offset;
    const lowerKeys = new Set(lower.map(key));
    if (lowerKeys.size !== inputs.length || inputs.some(input => !lowerKeys.has(key(input)))) return 0;
  }
  const offsets = new Map<number, number[]>();
  for (const { source, offset } of inputs) {
    if (!offsets.has(source)) offsets.set(source, []);
    offsets.get(source)!.push(offset);
  }
  const sources = [...offsets.keys()];
  // The shared columns replace this many vector loads per steady-state
  // output. Use a conservative cutoff when the engine is unknown.
  if (sum && portableBoxSums() && inputs.length - sources.length < 8) return 0;
  // The measured five-row gradient was throughput-neutral on AMD64 Wago.
  if (rectangularGradient && sources.length > schedule.rectangularGradientRows) return 0;
  const firstRow = offsets.get(sources[0])!;
  for (const row of offsets.values()) row.sort((a, d) => a - d);
  const taps = rectangular ? firstRow.length : rows ? 3 : inputs.length;
  if (rowMask
    ? (runtimeOnly?.packedRows === "jsc" && taps === 9) ||
      (runtimeOnly?.packedRows === "wago" && sources.length === 5)
    : runtimeOnly?.packedWide && taps === 9) {
    packedMask = true;
    layout = "packed-pairs4";
  }
  const tapStride = firstRow[1] - firstRow[0];
  const tapBytes = firstRow[firstRow.length - 1] - firstRow[0];
  const regular = [...offsets.values()].every(row => row.length === taps &&
    row.every((x, i) => x === row[0] + i * tapStride));
  let horizontal: { offset: number; weight: number }[] | undefined;
  let grouped: ReturnType<typeof groupBoxRows>;
  let rowWeights: number[] = [];
  if (sumResult) {
    const weights = sources.map(source => offsets.get(source)!.map(offset => tapWeights.get(source)!.get(offset)!));
    rowWeights = weights.map(row => row[0]);
    if (!regular || weights.some(row => row.some(weight => weight !== row[0]))) {
      const separable = process.env["AS_SIMD_NATIVE_SEPARABLE_BOX"] !== "0" && taps <= 9 &&
        [...offsets.values()].every(row => row.length === taps &&
          row.every((offset, i) => offset - row[0] === firstRow[i] - firstRow[0] &&
            (offset - row[0]) % sumResult.bytes === 0));
      const factors = separable ? factorBoxWeights(weights, sumResult.normalize) : undefined;
      if (factors) {
        rowWeights = factors.vertical;
        horizontal = factors.horizontal.map((weight, i) => ({ offset: firstRow[i] - firstRow[0], weight }));
      } else if (groupedBoxSumsEnabled() && inputs.length >= sources.length + 2) {
        grouped = groupBoxRows(sources.map((source, row) => ({
          source, taps: offsets.get(source)!.map((offset, i, offsets) => ({ offset: offset - offsets[0], weight: weights[row][i] })),
        })), sumResult.bytes);
      }
      if (!horizontal && !grouped) return 0;
    }
    if (tapConstants.size && !grouped) return 0;
  }
  const widthOfLane = sumResult?.bytes ?? extremaWidth.get(operation);
  const tunedStrided = schedule.stridedEngine && !rows && !binary && !gradient && sources.length === 1 &&
    widthOfLane && tapStride > widthOfLane && (taps === 3 || taps === 5);
  if (tunedStrided) {
    // The five-tap tree shares partial extrema. JSC prefers adjacent pairs
    // for the middle strides, where both taps can use ordinary vector loads.
    layout = taps === 5 ? "tree-load4" : schedule.stridedEngine === "jsc" && tapStride === 4
      ? "pairs4" : "roll-lanes-stream4-index";
    minimum = 64;
  } else if (schedule.wide && inputs.length >= schedule.wide.taps) {
    layout = schedule.wide.layout;
    minimum = schedule.wide.minimum;
  }
  const laneWindow = !tunedStrided && !rows && !binary && !gradient && inputs.length === 3 && (widthOfLane ?? 0) > 1
    ? schedule.laneWindows : undefined;
  if (laneWindow) {
    layout = laneWindow.layout;
    minimum = laneWindow.minimum;
  }
  if (!layout) return 0;
  if (mask && signedByteComparisons.has(mask.op) && !layout.startsWith("tree") && !layout.startsWith("mask") && !packedMask) return 0;
  if (horizontal?.length === 5 && horizontal.every(({ offset, weight }, i) => offset === i * widthOfLane! && weight > 0) &&
      process.env["AS_SIMD_NATIVE_BOX_SUM"] === undefined && simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc") {
    // The five-tap halfword smoother favors one vector at a time. The
    // word path keeps four outputs and a shared displacement.
    if (widthOfLane === 2) layout = "sum1";
    if (widthOfLane === 4) layout = "sum4-index";
  }
  const indexed = layout.endsWith("-index");
  if (indexed) layout = layout.slice(0, -"-index".length);
  const streamed = layout.includes("-stream") && !gradient;
  const paired = layout.startsWith("pairs");
  const tree = layout.startsWith("tree");
  const rollLanes = layout === "roll-lanes-stream4";
  const laneBytes = !binary && (paired || tree || rows || horizontalGradient || rollLanes) ? widthOfLane : 1;
  if (!laneBytes || (gradientTree ? taps < 5 || tapBytes > 16 :
      !rows && !tree && !layout.startsWith("mask") && !packedMask && inputs.length !== 3) ||
      (!rows && !paired && !tree && !horizontalGradient && !binary && !rollLanes &&
        ![b.MaxUVecI8x16, b.MinUVecI8x16, b.XorVec128].includes(outer.op))) return 0;
  // Interleaved channels widen the distance between taps without changing
  // the vector lane width. Box sums can reuse columns across a larger halo.
  const strided = tapStride !== laneBytes;
  if (strided && !grouped && ((!sum && !gradientTree && !tunedStrided && process.env["AS_SIMD_NATIVE_STRIDED_WINDOWS"] !== "1") ||
      (!sum && !extremaWidth.has(operation)) || mask || layout.includes("overlap") || layout === "zero" ||
      tapStride <= 0 || tapStride % laneBytes || (!sum && tapBytes > 16))) return 0;
  if ((rectangular && !grouped && (taps < (horizontal ? 2 : sum || rowMask ? 3 : 4) || (sum ? taps > 17 || tapBytes > 64 : taps > 9))) ||
      (rows ? sources.length < 2 || sources.length > (rectangular ? 5 : 4) : sources.length !== 1) ||
      (!horizontal && !grouped && !regular)) return 0;
  const src = sources[0];

  const cursors = new Set<number>();
  for (const expr of body.slice(1)) {
    const set = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (!set || set.isTee || set.index === count || set.index === saved ||
        cursors.has(set.index)) return 0;
    const add = as<b.BinaryInfo>(set.value, b.BinaryId);
    const aliasLocal = sum ? local(set.value) : undefined;
    const alias = aliasLocal === undefined ? undefined : rowAliases.get(aliasLocal);
    if (!(alias?.source === set.index && alias.offset === 16) &&
        (add?.op !== b.AddInt32 || local(add.left) !== set.index ||
         as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16)) return 0;
    cursors.add(set.index);
  }
  if (!cursors.has(dst) || sources.some(source => !cursors.has(source)) ||
      [...rowAliases.keys()].some(alias => cursors.has(alias)) ||
      tapConstants.has(saved) || [...tapConstants.keys()].some(scratch => cursors.has(scratch))) return 0;
  const runtimeBound = mask && "local" in mask.bound ? mask.bound.local : undefined;
  if (runtimeBound !== undefined && (runtimeBound === count || runtimeBound === saved || cursors.has(runtimeBound)))
    return 0;

  if (!tree && schedule.adaptive && !laneWindow && outer.op !== b.XorVec128) {
    const withinRange = m.i32.le_u(
      m.i32.sub(m.local.get(count, b.i32), m.i32.const(256)), m.i32.const(8192 - 256),
    );
    const pairs = reuseNativeWindows(m, func, body, count, saved, loopName + "-pairs",
      { ...schedule, layout: "pairs4", minimum, adaptive: false, wide: undefined, rowLayouts: [] });
    const rolling = reuseNativeWindows(m, func, body, count, saved, loopName,
      { ...schedule, adaptive: false, wide: undefined });
    return pairs && rolling ? m.if(withinRange, pairs, rolling) : 0;
  }

  // min/max are idempotent: f(a, b, c) = f(f(a, b), f(b, c)).
  // Retaining adjacent pairs removes one shuffle from each output.
  const provisionalBytes = layout === "pairs-overlap" ? laneBytes : layout === "overlap" || layout === "zero" ? 2 : 0;
  const width = sum ? Number(layout.slice("sum".length)) : provisionalBytes ? 16 / provisionalBytes - 1 :
    layout === "tree1" || layout.startsWith("tree1-") ? 1 : layout.endsWith("8") ? 8 : layout.endsWith("4") ? 4 : 2;
  const rolling = layout.startsWith("roll") || (paired && !provisionalBytes);
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(func: number, type: number): number;
    _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const at = (n: number) => m.local.get(n, b.i32);
  const c = (n: number) => m.i32.const(n);
  const index = indexed ? slot(b.i32) : 0;
  const address = (cursor: number) => indexed ? m.i32.add(at(cursor), at(index)) : at(cursor);
  const offsetOf = (source: number) => offsets.get(source)![0];
  const loadAt = (source: number, offset: number) => {
    const base = address(source);
    const first = offsetOf(source);
    // The span guard below proves this rebased pointer cannot wrap.
    return m.v128.load(offset, 1, first ? m.i32.add(base, c(first)) : base);
  };
  const span = slot(b.i64);
  const limit = slot(b.i64);
  const end = (p: number, extra: number) => m.i64.add(
    m.i64.extend_u(at(p)), m.i64.add(m.local.get(span, b.i64), m.i64.const(extra)));
  const fits = (p: number, extra: number) => m.i64.le_u(end(p, extra), m.local.get(limit, b.i64));
  // An overlapping store writes two provisional bytes. Leave them behind the
  // next load or require the whole output to start after the input.
  const halo = (source: number) => grouped ? offsets.get(source)!.at(-1)! : offsetOf(source) + tapBytes;
  const nonInterfering = (source: number) => {
    const first = offsetOf(source);
    const extendedSource = () => m.i64.extend_u(at(source));
    const beforeSource = provisionalBytes || first ? m.i64.le_u(
      m.i64.add(m.i64.extend_u(at(dst)), m.i64.const(provisionalBytes)),
      first ? m.i64.add(extendedSource(), m.i64.const(first)) : extendedSource(),
    ) : m.i32.le_u(at(dst), at(source));
    return m.i32.or(beforeSource, m.i64.le_u(end(source, halo(source)), m.i64.extend_u(at(dst))));
  };
  const safe = sources.slice(1).reduce((guard, source) => m.i32.and(guard,
    m.i32.and(fits(source, halo(source)), nonInterfering(source))),
  m.i32.and(
    m.i32.and(fits(src, halo(src)), fits(dst, 0)), nonInterfering(src),
  ));
  const combine = (a: number, d: number) => raw._BinaryenBinary(m.ptr, operation, a, d);
  const boundSlot = runtimeBound === undefined ? undefined : slot(b.v128);
  const threshold = (bound: MaskBound) => "literal" in bound
    ? m.v128.const(Array(16).fill(bound.literal)) : m.local.get(boundSlot!, b.v128);
  // Integer extrema and wrapping sums commute. Reduce each vertical column once before
  // assembling the horizontal windows, including the carried vectors.
  const testMask = (value: number) => mask ? raw._BinaryenBinary(m.ptr, mask.op, value, threshold(mask.bound)) : value;
  let mergeColumn = combine;
  if (rowMask && mask) {
    // An ordered comparison distributes over min/max. Reduce a column's
    // intensity first and produce its binary mask with one comparison.
    const increasing = mask.op === b.GtSVecI8x16 || mask.op === b.GeSVecI8x16 ||
      mask.op === b.GtUVecI8x16 || mask.op === b.GeUVecI8x16;
    const maximum = increasing === (mask.combine === b.OrVec128);
    const signed = signedByteComparisons.has(mask.op);
    const op = maximum ? signed ? b.MaxSVecI8x16 : b.MaxUVecI8x16 : signed ? b.MinSVecI8x16 : b.MinUVecI8x16;
    mergeColumn = (a, d) => raw._BinaryenBinary(m.ptr, op, a, d);
  }
  const weighted = rowWeights.some(weight => weight !== 1);
  const column = (offset: number) => {
    if (sumResult && weighted) return sumResult.column(sources.map((source, i) =>
      ({ value: loadAt(source, offset), weight: rowWeights[i] })));
    let vectors = sources.map(source => loadAt(source, offset)).map(value => rowMask ? value : testMask(value));
    if (!rectangular || layout.includes("-chain")) return vectors.reduce(combine);
    // Independent pairs shorten the dependency chain for taller windows.
    while (vectors.length > 1) {
      const next: number[] = [];
      for (let i = 0; i < vectors.length; i += 2)
        next.push(i + 1 < vectors.length ? mergeColumn(vectors[i], vectors[i + 1]) : vectors[i]);
      vectors = next;
    }
    return rowMask ? testMask(vectors[0]) : vectors[0];
  };
  const label = loopName + "-as-simd-native-windows";
  const finish = (steps: number[], seed: number[], needed: number) => {
    if (runtimeBound !== undefined) seed.unshift(m.local.set(boundSlot!, m.i8x16.splat(at(runtimeBound))));
    const after: number[] = [];
    let hasWork: number;
    if (indexed) {
      // The halo proves the full span fits below 4 GiB and leaves a tail.
      // Publish the original cursors only when control returns to that tail.
      const last = slot(b.i32);
      seed.unshift(m.local.set(index, c(0)),
        m.local.set(last, m.i32.shl(m.i32.sub(at(count), c(needed)), c(4))));
      steps.push(m.local.set(index, m.i32.add(at(index), c(width * 16))));
      hasWork = m.i32.le_u(at(index), at(last));
      for (const cursor of cursors) after.push(m.local.set(cursor, address(cursor)));
      after.push(m.local.set(count, m.i32.sub(at(count), m.i32.shr_u(at(index), c(4)))));
    } else {
      for (const cursor of cursors)
        steps.push(m.local.set(cursor, m.i32.add(at(cursor), c(width * 16))));
      steps.push(m.local.set(count, m.i32.sub(at(count), c(width))));
      hasWork = m.i32.gt_u(at(count), c(needed - 1));
    }
    const topTest = layout.endsWith("-top");
    steps.push(topTest ? m.br(label) : m.br(label, hasWork));
    const loopBody = m.block(null, steps);
    const loop = m.loop(label, topTest ? m.if(hasWork, loopBody) : loopBody);
    const first = Math.max(minimum, needed);
    const entry = laneWindow?.maximum === undefined ? m.i32.ge_u(at(count), c(first)) :
      m.i32.le_u(m.i32.sub(at(count), c(first)), c(laneWindow.maximum - first));
    return m.if(entry, m.block(null, [
      m.local.set(span, m.i64.shl(m.i64.extend_u(at(count)), m.i64.const(4))),
      m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
      m.if(safe, seed.length ? m.block(null, [...seed, loop, ...after]) : loop),
    ]));
  };
  if (sumResult) {
    const storeSum = (offset: number, value: number) =>
      m.v128.store(offset, store.align, address(dst), sumResult.finish(value, sumBias));
    const { steps, seed, needed } = grouped
      ? scheduleGroupedBox(m, width, grouped, () => slot(b.v128), loadAt,
        values => sumResult.column(values), values => sumResult.horizontal(values), storeSum)
      : horizontal
      ? scheduleSeparableBox(m, width, horizontal, () => slot(b.v128), column,
        values => sumResult.horizontal(values), storeSum)
      : scheduleBoxSum(m, width, taps, tapStride, () => slot(b.v128), column, combine, storeSum);
    return finish(steps, seed, needed);
  }
  if (binary && (layout.startsWith("mask") || packedMask)) {
    const flags = Array.from({ length: width + 1 }, () => slot(b.i32));
    const load = (i: number) => m.local.set(flags[i], m.i8x16.bitmask(column(i * 16)));
    const storeMask = (i: number, bits: number) => {
      const bytes = m.i16x8.splat(bits);
      const spread = m.i8x16.shuffle(bytes, m.v128.const(Array(16).fill(0)), Array.from({ length: 16 }, (_, j) => j >> 3));
      const laneFlags = m.v128.const(Array.from({ length: 16 }, (_, j) => 1 << (j & 7)));
      return m.v128.store(i * 16, 1, address(dst), m.i8x16.eq(m.v128.and(spread, laneFlags), m.copyExpression(laneFlags)));
    };
    const steps: number[] = [];
    if (layout === "packed-pairs4") {
      const packed = slot(b.i64);
      const get = () => m.local.get(packed, b.i64);
      const join = operation === b.OrVec128 ? m.i64.or : m.i64.and;
      const bits = (i: number) => m.i64.extend_u(at(flags[i]));
      const shifts = windowShifts(taps, 1, 1);
      for (let i = 0; i < width; i += 2) {
        steps.push(load(i + 1), load(i + 2));
        // Two output vectors share one scalar reduction. The third
        // mask supplies the right halo for the second vector.
        const pair = m.i32.or(at(flags[i]), m.i32.shl(at(flags[i + 1]), c(16)));
        steps.push(m.local.set(packed, m.i64.or(m.i64.extend_u(pair), m.i64.shl(bits(i + 2), m.i64.const(32)))));
        for (const shift of shifts)
          steps.push(m.local.set(packed, join(get(), m.i64.shr_u(get(), m.i64.const(shift)))));
        steps.push(storeMask(i, m.i32.wrap(get())), storeMask(i + 1, m.i32.wrap(m.i64.shr_u(get(), m.i64.const(16)))));
      }
    } else {
      const packed = slot(b.i32);
      const join = operation === b.OrVec128 ? m.i32.or : m.i32.and;
      for (let i = 0; i < width; i++) {
        steps.push(load(i + 1));
        steps.push(m.local.set(packed, m.i32.or(at(flags[i]), m.i32.shl(at(flags[i + 1]), c(16)))));
        let merged = at(packed);
        if (packedMask) {
          // Grow the covered neighborhood by combining intervals already
          // reduced by the previous stage.
          for (const shift of windowShifts(taps, 1, 1))
            steps.push(m.local.set(packed, join(at(packed), m.i32.shr_u(at(packed), c(shift)))));
        } else {
          for (let shift = 1; shift < taps; ++shift)
            merged = join(merged, m.i32.shr_u(at(packed), c(shift)));
        }
        steps.push(storeMask(i, merged));
      }
    }
    steps.push(m.local.set(flags[0], at(flags[width])));
    return finish(steps, [load(0)], width + 1);
  }
  if (gradientTree && extrema) {
    const { steps, seed, needed } = separableGradient(m, () => slot(b.v128),
      (kind, a, b) => raw._BinaryenBinary(m.ptr, kind, a, b), extrema, outer.op, sources, loadAt,
      () => address(dst), width, taps, tapStride);
    return finish(steps, seed, needed);
  }
  if (horizontalGradient && extrema) {
    const reduce = (kind: number, a: number, x: number, y: number) => raw._BinaryenBinary(m.ptr, kind,
      raw._BinaryenBinary(m.ptr, kind, m.local.get(a, b.v128), m.local.get(x, b.v128)), m.local.get(y, b.v128));
    const output = (i: number, [a, x, y]: number[]) => m.v128.store(i * 16, 1, address(dst),
      raw._BinaryenBinary(m.ptr, outer.op, reduce(extrema[0], a, x, y), reduce(extrema[1], a, x, y)));
    if (layout.includes("-load") || layout.includes("-preload")) {
      const preload = layout.includes("-preload");
      const taps = [0, tapStride, tapBytes];
      const slots = Array.from({ length: preload ? width : 1 }, () => taps.map(() => slot(b.v128)));
      const inputs = (i: number, locals: number[]) => taps.map((offset, tap) =>
        m.local.set(locals[tap], column(i * 16 + offset)));
      const steps: number[] = [];
      if (preload) {
        for (const [i, locals] of slots.entries()) steps.push(...inputs(i, locals));
        for (const [i, locals] of slots.entries()) steps.push(output(i, locals));
      } else {
        for (let i = 0; i < width; i++) steps.push(...inputs(i, slots[0]), output(i, slots[0]));
      }
      // Replay the last iteration in the original loop. Its vector tees
      // can be read by code after the loop.
      return finish(steps, [], width + 1);
    }
    const columns = Array.from({ length: width + 1 }, () => slot(b.v128));
    const shifted = [slot(b.v128), slot(b.v128)];
    const masks = [tapStride, tapBytes].map(shift => Array.from({ length: 16 }, (_, i) => i + shift));
    const get = (index: number) => m.local.get(index, b.v128);
    const load = (i: number) => m.local.set(columns[i], column(i * 16));
    const steps: number[] = [];
    for (let i = 0; i < width; i++) {
      steps.push(load(i + 1));
      for (const [j, mask] of masks.entries())
        steps.push(m.local.set(shifted[j], m.i8x16.shuffle(get(columns[i]), get(columns[i + 1]), mask)));
      steps.push(output(i, [columns[i], ...shifted]));
    }
    steps.push(m.local.set(columns[0], get(columns[width])));
    return finish(steps, [load(0)], width + 1);
  }
  if (extrema) {
    const sourceSlots = sources.map(() => slot(b.v128));
    const max = Array.from({ length: width + 1 }, () => slot(b.v128));
    const min = Array.from({ length: width + 1 }, () => slot(b.v128));
    const v = (index: number) => m.local.get(index, b.v128);
    const masks = [tapStride, tapBytes].map(shift => Array.from({ length: 16 }, (_, i) => i + shift));
    const reduce = (kind: number, a: number, d: number) => raw._BinaryenBinary(m.ptr, kind, a, d);
    const load = (i: number) => [
      ...sources.map((source, j) => m.local.set(sourceSlots[j], loadAt(source, i * 16))),
      m.local.set(max[i], sourceSlots.map(v).reduce((a, d) => reduce(extrema[0], a, d))),
      m.local.set(min[i], sourceSlots.map(v).reduce((a, d) => reduce(extrema[1], a, d))),
    ];
    const horizontal = (kind: number, slots: number[], i: number) =>
      masks.reduce((value, mask) =>
        reduce(kind, value, m.i8x16.shuffle(v(slots[i]), v(slots[i + 1]), mask)), v(slots[i]));
    const output = (i: number) => {
      const value = reduce(outer.op, horizontal(extrema[0], max, i), horizontal(extrema[1], min, i));
      return m.v128.store(i * 16, 1, at(dst), value);
    };
    const steps: number[] = [];
    if (layout.startsWith("gradient-stream")) {
      for (let i = 0; i < width; i++) steps.push(...load(i + 1), output(i));
    } else {
      for (let i = 1; i <= width; i++) steps.push(...load(i));
      for (let i = 0; i < width; i++) steps.push(output(i));
    }
    steps.push(m.local.set(max[0], v(max[width])), m.local.set(min[0], v(min[width])));
    return finish(steps, load(0), width + 1);
  }
  if (tree) {
    const { steps, seed, needed } = separableExtrema(
      m, () => slot(b.v128), combine, column, () => address(dst), width, taps, tapStride, layout === "tree-load4",
    );
    return finish(steps, seed, needed);
  }
  const masks = [tapStride, tapBytes].map(shift => Array.from({ length: 16 }, (_, i) => i + shift));
  const vectors = Array.from({ length: provisionalBytes ? 1 : width + 1 }, () => slot(b.v128));
  const vector = (i: number) => m.local.get(vectors[i], b.v128);
  const inputAt = (offset: number) => {
    const first = column(offset);
    return paired ? combine(first, column(offset + tapStride)) : first;
  };
  const load = (i: number) => m.local.set(vectors[i], inputAt(i * 16));
  const output = (offset: number, first: () => number, second: () => number) => {
    const adjacent = combine(first(), m.i8x16.shuffle(first(), second(), masks[0]));
    const result = paired ? adjacent : combine(adjacent, m.i8x16.shuffle(first(), second(), masks[1]));
    return m.v128.store(offset, 1, address(dst), result);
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
  } else if (streamed) {
    // Load one halo vector at a time. The previous vector dies after the store.
    for (let i = 0; i < width; i++)
      steps.push(load(i + 1), output(i * 16, () => vector(i), () => vector(i + 1)));
  } else {
    for (let i = rolling ? 1 : 0; i < vectors.length; i++) steps.push(load(i));
    for (let i = 0; i < width; i++) steps.push(output(i * 16, () => vector(i), () => vector(i + 1)));
  }
  if (rolling) steps.push(m.local.set(vectors[0], vector(width)));
  // Keep at least one original iteration so the last two bytes never require
  // a speculative full-vector load beyond the source span.
  return finish(steps, rolling ? [load(0)] : [], width + 1);
}
