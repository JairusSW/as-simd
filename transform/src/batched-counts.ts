import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { neutralScannerBatchProfile, simdTarget } from "./target.js";
import { predicateWidth } from "./threshold-reduction.js";

const byteComparisons = new Set([
  b.EqVecI8x16,
  b.NeVecI8x16,
  b.LtSVecI8x16,
  b.LtUVecI8x16,
  b.LeSVecI8x16,
  b.LeUVecI8x16,
  b.GtSVecI8x16,
  b.GtUVecI8x16,
  b.GeSVecI8x16,
  b.GeUVecI8x16,
]);

const halfwordComparisons = new Set([
  b.EqVecI16x8, b.NeVecI16x8, b.LtSVecI16x8, b.LtUVecI16x8,
  b.LeSVecI16x8, b.LeUVecI16x8, b.GtSVecI16x8, b.GtUVecI16x8,
  b.GeSVecI16x8, b.GeUVecI16x8,
]);

// Each update must be an independent sum of comparison masks.
// Moving a sum to the chunk exit would otherwise change a later predicate.
function independent(expr: number, counters: Set<number>, extended = false,
  checkLoad?: (load: b.LoadInfo) => boolean): boolean {
  const n = b.getExpressionInfo(expr);
  const operand = (child: number) => independent(child, counters, extended, checkLoad);
  switch (n.id) {
    case b.LocalGetId:
      return !counters.has((n as b.LocalGetInfo).index);
    case b.LocalSetId: {
      const set = n as b.LocalSetInfo;
      return !counters.has(set.index) && operand(set.value);
    }
    case b.ConstId:
    case b.GlobalGetId:
      return true;
    case b.UnaryId:
      return operand((n as b.UnaryInfo).value);
    case b.LoadId: {
      const load = n as b.LoadInfo;
      return (!checkLoad || checkLoad(load)) && operand(load.ptr);
    }
    case b.BinaryId: {
      const op = n as b.BinaryInfo;
      return operand(op.left) && operand(op.right);
    }
    case b.BlockId:
      return extended && (n as b.BlockInfo).children.every(operand);
    case b.DropId:
      return extended && operand((n as b.DropInfo).value);
    case b.SIMDShuffleId: {
      const pair = n as b.SIMDShuffleInfo;
      return extended && operand(pair.left) && operand(pair.right);
    }
    case b.SIMDShiftId: {
      const shift = n as b.SIMDShiftInfo;
      return extended && operand(shift.vec) && operand(shift.shift);
    }
    default:
      return false;
  }
}

function canonicalMask(expr: number, comparisons = byteComparisons): boolean {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.BlockId) return canonicalMask((n as b.BlockInfo).children.at(-1)!, comparisons);
  if (n.id === b.UnaryId && (n as b.UnaryInfo).op === b.NotVec128)
    return canonicalMask((n as b.UnaryInfo).value, comparisons);
  if (n.id !== b.BinaryId) return false;
  const op = n as b.BinaryInfo;
  return comparisons.has(op.op) ||
    ([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(op.op) &&
     canonicalMask(op.left, comparisons) && canonicalMask(op.right, comparisons));
}

function equalInsteadOfNotEqual(m: b.Module, expr: number): number {
  const node = b.getExpressionInfo(expr);
  if (node.id === b.BlockId) {
    const { name, children } = node as b.BlockInfo;
    if (name || !children.length) return 0;
    const equal = equalInsteadOfNotEqual(m, children.at(-1)!);
    return equal ? m.block(null, [...children.slice(0, -1), equal], b.v128) : 0;
  }
  if (node.id !== b.BinaryId) return 0;
  const { op, left, right } = node as b.BinaryInfo;
  return op === b.NeVecI8x16 ? m.i8x16.eq(left, right) : 0;
}

/** Materialize the low sixteen scalar mask bits as whole-byte predicates. */
type MaskSchedule = "any" | "simple" | "compare";
type HalfwordSelection = "single" | "any";
export const affineBatchSize = 64;

function comparisonMask(m: b.Module, expr: number): number {
  if (canonicalMask(expr)) return expr;
  const op = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (op.id !== b.BinaryId) return 0;
  if (op.op === b.OrVec128 || op.op === b.AndVec128 || op.op === b.XorVec128) {
    const left = comparisonMask(m, op.left), right = comparisonMask(m, op.right);
    if (!left || !right) return 0;
    if (op.op === b.OrVec128) return m.v128.or(left, right);
    if (op.op === b.AndVec128) return m.v128.and(left, right);
    return m.v128.xor(left, right);
  }
  const splat = (x: number) => m.i8x16.splat(m.i32.const(x));
  if (op.op === b.SubSatUVecI8x16) {
    const minuend = integerSplat(m, op.left, 8);
    if (minuend !== undefined && minuend >= 128) return m.i8x16.le_u(op.right, splat(minuend - 128));
    const subtrahend = integerSplat(m, op.right, 8);
    if (subtrahend !== undefined && subtrahend < 128) return m.i8x16.ge_u(op.left, splat(subtrahend + 128));
  }
  if (op.op === b.AddSatUVecI8x16) {
    const right = integerSplat(m, op.right, 8);
    if (right !== undefined && right < 128) return m.i8x16.ge_u(op.left, splat(128 - right));
    const left = integerSplat(m, op.left, 8);
    if (left !== undefined && left < 128) return m.i8x16.ge_u(op.right, splat(128 - left));
  }
  return 0;
}

function vectorMask(m: b.Module, expr: number, schedule: MaskSchedule): { bits: number; high: number } | undefined {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.BlockId) {
    const { children } = n as b.BlockInfo;
    const mask = vectorMask(m, children.at(-1)!, schedule);
    if (mask) return { bits: m.block(null, [...children.slice(0, -1), mask.bits], b.v128), high: mask.high };
    return;
  }
  if (n.id === b.UnaryId) {
    const mask = n as b.UnaryInfo;
    if (mask.op !== b.BitmaskVecI8x16) return;
    const bits = schedule === "compare" ? comparisonMask(m, mask.value) : canonicalMask(mask.value) ? mask.value : 0;
    if (bits) return { bits, high: 0 };
    if (schedule !== "simple") return { bits: m.i8x16.shr_s(mask.value, m.i32.const(7)), high: 0 };
    return;
  }
  if (n.id === b.ConstId) {
    const value = (n as b.ConstInfo).value;
    if (typeof value !== "number" || n.type !== b.i32) return;
    const bytes = Array.from({ length: 16 }, (_, lane) => value & (1 << lane) ? 255 : 0);
    return { bits: m.v128.const(bytes), high: value >>> 16 };
  }
  if (n.id !== b.BinaryId) return;
  const op = n as b.BinaryInfo;
  if (![b.AndInt32, b.OrInt32, b.XorInt32].includes(op.op)) return;
  const a = vectorMask(m, op.left, schedule);
  const c = vectorMask(m, op.right, schedule);
  if (!a || !c) return;
  switch (op.op) {
    case b.AndInt32: return { bits: m.v128.and(a.bits, c.bits), high: a.high & c.high };
    case b.OrInt32: return { bits: m.v128.or(a.bits, c.bits), high: a.high | c.high };
    default: return { bits: m.v128.xor(a.bits, c.bits), high: a.high ^ c.high };
  }
}

function affineUpdate(
  m: b.Module, set: b.LocalSetInfo, schedule: MaskSchedule, wide: boolean, step: number,
  halfwordSelection?: HalfwordSelection,
) {
  const masks: number[] = [];
  let bias = 0;
  let readsTotal = false;
  function collect(expr: number): boolean {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.BinaryId && (n as b.BinaryInfo).op === b.AddInt32) {
      const sum = n as b.BinaryInfo;
      return collect(sum.left) && collect(sum.right);
    }
    if (n.id === b.BinaryId && (n as b.BinaryInfo).op === b.SubInt32) {
      const difference = n as b.BinaryInfo;
      const constant = b.getExpressionInfo(difference.right) as b.ConstInfo;
      if (constant.id !== b.ConstId || constant.type !== b.i32) return false;
      bias = (bias - Number(constant.value)) | 0;
      return collect(difference.left);
    }
    if (n.id === b.ConstId && n.type === b.i32) {
      bias = (bias + Number((n as b.ConstInfo).value)) | 0;
      return true;
    }
    if (n.id === b.LocalGetId && (n as b.LocalGetInfo).index === set.index && !readsTotal) {
      readsTotal = true;
      return true;
    }
    if (n.id !== b.UnaryId || (n as b.UnaryInfo).op !== b.PopcntInt32 || masks.length === 2)
      return false;
    masks.push((n as b.UnaryInfo).value);
    return true;
  }
  if (!collect(set.value) || !readsTotal || !masks.length) return;
  let halfwords = masks.map(expr => {
    const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
    return mask.id === b.UnaryId && mask.op === b.BitmaskVecI16x8 ? mask.value : 0;
  });
  if (masks.length === 1 && !halfwords[0]) {
    // The x64 mask combiner may already have concatenated both predicates.
    const mask = b.getExpressionInfo(masks[0]) as b.UnaryInfo;
    if (mask.id === b.UnaryId && mask.op === b.BitmaskVecI8x16) {
      const pack = b.getExpressionInfo(mask.value) as b.BinaryInfo;
      if (pack.id === b.BinaryId && pack.op === b.NarrowSVecI16x8ToVecI8x16)
        halfwords = [pack.left, pack.right];
    }
  }
  if (halfwordSelection === "single" && (bias || halfwords.length !== 1)) return;
  let predicate: number;
  let lanes = 8;
  if (halfwords.every(Boolean)) {
    const canonical = halfwords.every(value => canonicalMask(value, halfwordComparisons));
    if (!canonical && schedule === "simple") return;
    if (wide) {
      lanes = 16;
      const full = halfwords.map(value => canonicalMask(value, halfwordComparisons)
        ? value : m.i16x8.shr_s(value, m.i32.const(15)));
      predicate = full.length === 2 ? m.i16x8.add(full[0], full[1]) : full[0];
    } else {
      predicate = m.i8x16.narrow_i16x8_s(halfwords[0], halfwords[1] ?? m.i8x16.splat(m.i32.const(0)));
      if (!canonical) predicate = m.i8x16.shr_s(predicate, m.i32.const(7));
    }
  } else {
    if (halfwordSelection || (!bias && masks.length === 1 && step === 16)) return;
    const counts = masks.map(expr => vectorMask(m, expr, schedule));
    if (!counts[0] || counts[0].high || (counts.length === 2 && (!counts[1] || counts[1].high))) return;
    predicate = counts[1] ? m.i8x16.add(counts[0].bits, counts[1].bits) : counts[0].bits;
  }
  return { index: set.index, predicate, bias, lanes };
}

export function batchMaskCounts(
  m: b.Module,
  func: number,
  body: number[],
  pos: number,
  label: string,
  enough: () => number,
  copyAt: (expr: number, block: number) => number,
  single?: {
    counter?: number;
    width: number;
    schedule: MaskSchedule;
    affineStep?: number;
    wide?: boolean;
    halfwordSelection?: HalfwordSelection;
  },
): number {
  if (single ? !body.length || body.length > 2 : body.length !== 2) return 0;
  const setup = single ? body.slice(0, -1) : [];
  if (!setup.every(expr => b.getExpressionId(expr) === b.LocalSetId)) return 0;
  const updates = [];
  for (const expr of single ? body.slice(-1) : body) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.isTee) return 0;
    if (single?.affineStep) {
      const update = affineUpdate(m, set, single.schedule, !!single.wide, single.affineStep,
        single.halfwordSelection);
      if (!update) return 0;
      updates.push(update);
      continue;
    }
    const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
    if (add.id !== b.BinaryId || add.op !== b.AddInt32) return 0;
    let read = b.getExpressionInfo(add.left) as b.LocalGetInfo;
    let count = b.getExpressionInfo(add.right) as b.UnaryInfo;
    if (single && read.id !== b.LocalGetId) {
      read = b.getExpressionInfo(add.right) as b.LocalGetInfo;
      count = b.getExpressionInfo(add.left) as b.UnaryInfo;
    }
    if (
      read.id !== b.LocalGetId ||
      read.index !== set.index ||
      count.id !== b.UnaryId ||
      count.op !== b.PopcntInt32
    )
      return 0;
    if (single) {
      const mask = vectorMask(m, count.value, single.schedule);
      if (!mask || mask.high) return 0;
      updates.push({ index: set.index, predicate: mask.bits, bias: 0, lanes: 8 });
    } else {
      const mask = b.getExpressionInfo(count.value) as b.UnaryInfo;
      if (mask.id !== b.UnaryId || mask.op !== b.BitmaskVecI8x16) return 0;
      const pred = b.getExpressionInfo(mask.value) as b.BinaryInfo;
      if (pred.id !== b.BinaryId || !byteComparisons.has(pred.op)) return 0;
      updates.push({ index: set.index, predicate: mask.value, bias: 0, lanes: 8 });
    }
  }
  const counters = new Set(updates.map((update) => update.index));
  if (
    counters.size !== (single ? 1 : 2) ||
    !setup.every(expr => independent(expr, counters, true)) ||
    !updates.every(u => independent(u.predicate, counters, !!single))
  )
    return 0;

  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const local = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const word = (i: number) => m.local.get(i, b.i32);
  const vec = (i: number) => m.local.get(i, b.v128);
  const end = local(b.i32);
  const requested = Number(process.env["AS_SIMD_BATCH_WIDTH"]);
  const width = single?.width ?? ([2, 8].includes(requested) ? requested : 4);
  const batch = single?.affineStep ? affineBatchSize : 128;
  const step = single?.affineStep ?? 16;
  const lanes = updates[0].lanes === 16 ? m.i16x8 : m.i8x16;
  // Equality can feed the byte accumulator directly. Count the
  // complement and correct once per batch instead of inverting every vector.
  const missOption = process.env["AS_SIMD_BATCH_COUNT_MISSES"];
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  const js = engine === "v8" || engine === "jsc";
  const preferMisses = neutralScannerBatchProfile() ||
    (target === "arm64" ? js || engine === "wago" : target === "x64" && js);
  const countMisses = !!single && !single.affineStep &&
    (missOption === "1" || (missOption === undefined && preferMisses));
  const equal = countMisses ? equalInsteadOfNotEqual(m, updates[0].predicate) : 0;
  const sums = updates.map(() =>
    Array.from({ length: width }, () => local(b.v128)),
  );
  const init = sums
    .flat()
    .map((i) => m.local.set(i, m.i8x16.splat(m.i32.const(0))));
  const steps = [];
  for (let k = 0; k < width; ++k) {
    for (const expr of setup) steps.push(copyAt(expr, k));
    for (const [i, update] of updates.entries()) {
      const acc = sums[i][k];
      steps.push(
        m.local.set(acc, lanes.sub(vec(acc), copyAt(equal || update.predicate, k))),
      );
    }
  }
  const flush = updates.map((u, i) => {
    let parts = sums[i].map(vec);
    // Each lane receives at most 128 increments before widening.
    while (parts.length > 1) {
      const pairs = [];
      for (let j = 0; j < parts.length; j += 2)
        pairs.push(lanes.add(parts[j], parts[j + 1]));
      parts = pairs;
    }
    const packed = parts[0];
    const tmp = local(b.v128);
    const widened = m.i32x4.extadd_pairwise_i16x8_u(
      u.lanes === 16 ? packed : m.i16x8.extadd_pairwise_i8x16_u(packed),
    );
    const lane = (n: number) => m.i32x4.extract_lane(vec(tmp), n);
    const total = word(u.index);
    const biased = u.bias ? m.i32.add(total, m.i32.const(Math.imul(u.bias, batch))) : total;
    const sum = m.i32.add(m.i32.add(lane(0), lane(1)), m.i32.add(lane(2), lane(3)));
    return m.block(null, [
      m.local.set(tmp, widened),
      m.local.set(
        u.index,
        m.i32.add(biased, equal ? m.i32.sub(m.i32.const(batch * 16), sum) : sum),
      ),
    ]);
  });
  const inner = label + "-inner";
  return m.if(
    enough(),
    m.loop(
      label,
      m.block(null, [
        ...init,
        m.local.set(end, m.i32.add(word(pos), m.i32.const(batch * step))),
        m.loop(
          inner,
          m.block(null, [
            ...steps,
            m.local.set(pos, m.i32.add(word(pos), m.i32.const(step * width))),
            m.br(inner, m.i32.ne(word(pos), word(end))),
          ]),
        ),
        ...flush,
        ...(single?.counter !== undefined
          ? [m.local.set(single.counter, m.i32.sub(word(single.counter), m.i32.const(batch)))]
          : []),
        m.br(label, enough()),
      ]),
    ),
  );
}

export type WideLaneCountSchedule = "lanes" | "packed" | "auto";

const wordComparisons = new Set([
  b.EqVecI32x4, b.NeVecI32x4, b.LtSVecI32x4, b.LtUVecI32x4,
  b.LeSVecI32x4, b.LeUVecI32x4, b.GtSVecI32x4, b.GtUVecI32x4,
  b.GeSVecI32x4, b.GeUVecI32x4,
]);

export function wideLaneCountSchedule(speedBuild: boolean): WideLaneCountSchedule | undefined {
  if (!speedBuild) return;
  const setting = process.env["AS_SIMD_WIDE_LANE_BATCH"];
  if (setting === "lanes" || setting === "packed") return setting;
  const target = simdTarget();
  if (setting !== undefined || (target !== "arm64" && target !== "x64")) return;
  const engine = process.env["AS_SIMD_ENGINE"];
  return engine === "v8" || engine === "jsc" || engine === "wago" ? "auto" : undefined;
}

type WideCount = { index: number; value: number; bytes: 4 | 8; canonical: boolean };
function wideUpdate(set: b.LocalSetInfo): WideCount | undefined {
  const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
  if (add.id !== b.BinaryId || add.op !== b.AddInt32) return;
  const readsCount = (expr: number) => b.getExpressionId(expr) === b.LocalGetId &&
    (b.getExpressionInfo(expr) as b.LocalGetInfo).index === set.index;
  const term = readsCount(add.left) ? add.right : readsCount(add.right) ? add.left : 0;
  if (!term) return;
  const pop = b.getExpressionInfo(term) as b.UnaryInfo;
  if (pop.id !== b.UnaryId || pop.op !== b.PopcntInt32) return;
  const mask = b.getExpressionInfo(pop.value) as b.UnaryInfo;
  if (mask.id !== b.UnaryId) return;
  const bytes = mask.op === b.BitmaskVecI32x4 ? 4 : mask.op === b.BitmaskVecI64x2 ? 8 : 0;
  if (bytes) return { index: set.index, value: mask.value, bytes, canonical: predicateWidth(mask.value) >= bytes };
  return undefined;
}

/** Count 32- and 64-bit lane predicates without extracting each bitmask. */
export function batchWideLaneCounts(m: b.Module, func: number, body: readonly number[], counter: number,
  strides: ReadonlyMap<number, number>, label: string, copyAt: (expr: number, i: number) => number,
  schedule: WideLaneCountSchedule): number {
  if (!body.length || body.length > 4 || !strides.size || strides.size > 2 ||
      [...strides.values()].some(step => step !== 16) || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything)) return 0;

  const updates = new Map<number, WideCount>();
  for (const expr of body) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.isTee) return 0;
    const update = wideUpdate(set);
    if (update) updates.set(expr, update);
    else if (b.getExpressionType(set.value) !== b.v128) return 0;
  }
  const totals = new Set([...updates.values()].map(update => update.index));
  if (!updates.size || updates.size > 3 || totals.size !== updates.size ||
      [...strides.keys()].some(cursor => totals.has(cursor))) return 0;
  const counts = [...updates.values()];
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  if (schedule === "auto" && (counts.some(update => !update.canonical) ||
      (target === "x64" && engine === "wago" && counts.length === 1))) return 0;
  const extents = new Map<number, number>();
  const checkedLoad = (load: b.LoadInfo) => {
    const ptr = b.getExpressionInfo(load.ptr) as b.LocalGetInfo;
    const offset = load.offset >>> 0;
    if (load.isAtomic || load.bytes !== 16 || load.type !== b.v128 ||
        ptr.id !== b.LocalGetId || !strides.has(ptr.index) || offset > 0xffffffbf) return false;
    extents.set(ptr.index, Math.max(extents.get(ptr.index) ?? 0, offset));
    return true;
  };
  for (const expr of body) {
    const value = updates.get(expr)?.value ?? expr;
    if (!independent(value, totals, true, checkedLoad)) return 0;
  }
  if (!extents.size) return 0;

  const raw = b as unknown as { _BinaryenFunctionAddVar(f: number, t: number): number };
  const alloc = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const get = (i: number) => m.local.get(i, b.i32);
  const vec = (i: number) => m.local.get(i, b.v128);
  const i64 = (i: number) => m.local.get(i, b.i64);
  const group = 4;
  const bytes = 16 * group;
  const enough = () => m.i32.ge_u(get(counter), m.i32.const(group));
  const inner = label + "-chunk";
  const groups = alloc(b.i32), span = alloc(b.i64), limit = alloc(b.i64);
  const init: number[] = [], pack: number[] = [], flush: number[] = [];
  const first = b.getExpressionInfo(counts[0].value) as b.BinaryInfo;
  const packWordComparison = schedule === "auto" && target === "arm64" && (engine === "v8" || engine === "jsc") &&
    counts.length === 1 && counts[0].bytes === 4 && extents.size === 1 &&
    first.id === b.BinaryId && wordComparisons.has(first.op) &&
    (integerSplat(m, first.left, 32) !== undefined || integerSplat(m, first.right, 32) !== undefined);
  const usePacked = packWordComparison || schedule === "packed" && counts.some(update => update.bytes === 4);
  const plans = new Map<number, (offset: number) => number>();
  for (const [expr, { index, value, bytes, canonical }] of updates) {
    const packed = usePacked && bytes === 4;
    const ops = bytes === 4 ? m.i32x4 : m.i64x2;
    let sum: number;
    if (packed) {
      const bank = alloc(b.v128);
      const masks = Array.from({ length: group }, () => alloc(b.v128));
      plans.set(expr, i => m.local.set(masks[i], copyAt(value, i)));
      const low = m.i16x8.narrow_i32x4_s(vec(masks[0]), vec(masks[1]));
      const high = m.i16x8.narrow_i32x4_s(vec(masks[2]), vec(masks[3]));
      const lanes = m.i8x16.narrow_i16x8_s(low, high);
      const mask = canonical ? lanes : m.i8x16.shr_s(lanes, m.i32.const(7));
      init.push(m.local.set(bank, m.v128.const(new Uint8Array(16))));
      pack.push(m.local.set(bank, m.i8x16.sub(vec(bank), mask)));
      sum = m.i32x4.extadd_pairwise_i16x8_u(m.i16x8.extadd_pairwise_i8x16_u(vec(bank)));
    } else {
      const banks = [alloc(b.v128), alloc(b.v128)];
      plans.set(expr, i => {
        const bank = banks[i % banks.length];
        const valueAt = copyAt(value, i);
        return m.local.set(bank, ops.sub(vec(bank), canonical ? valueAt : ops.shr_s(valueAt, m.i32.const(bytes * 8 - 1))));
      });
      init.push(...banks.map(bank => m.local.set(bank, m.v128.const(new Uint8Array(16)))));
      sum = ops.add(vec(banks[0]), vec(banks[1]));
    }
    const saved = alloc(b.v128);
    const extract = (lane: number) => bytes === 4 ? m.i32x4.extract_lane(vec(saved), lane) :
      m.i32.wrap(m.i64x2.extract_lane(vec(saved), lane));
    const count = Array.from({ length: 16 / bytes }, (_, i) => extract(i))
      .reduce((a, c) => m.i32.add(a, c), get(index));
    flush.push(m.local.set(saved, sum), m.local.set(index, count));
  }

  const steps = Array.from({ length: group }, (_, i) =>
    body.map(expr => plans.get(expr)?.(i) ?? copyAt(expr, i))).flat();
  const advance = [...strides.keys()].map(cursor =>
    m.local.set(cursor, m.i32.add(get(cursor), m.i32.const(bytes))));
  const ready = [...extents].map(([cursor, offset]) => m.i64.le_u(
    m.i64.add(m.i64.add(m.i64.extend_u(get(cursor)), m.i64.const(BigInt(offset))), i64(span)), i64(limit),
  )).reduce((a, c) => m.i32.and(a, c));
  const available = () => m.i32.shr_u(get(counter), m.i32.const(2));
  // The packed byte banks collect at most 128 masks per lane.
  const take = usePacked ? m.select(m.i32.lt_u(available(), m.i32.const(128)), available(), m.i32.const(128)) : available();
  return m.if(enough(), m.block(null, [
    m.local.set(span, m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(ready, m.loop(label, m.block(null, [
      ...init,
      m.local.set(groups, take),
      m.local.set(counter, m.i32.sub(get(counter), m.i32.shl(get(groups), m.i32.const(2)))),
      m.loop(inner, m.block(null, [
        ...steps, ...pack, ...advance,
        m.br(inner, m.local.tee(groups, m.i32.sub(get(groups), m.i32.const(1)), b.i32)),
      ])),
      ...flush,
      m.br(label, enough()),
    ]))),
  ]));
}
