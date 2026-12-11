import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { simdTarget } from "./target.js";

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
function independent(expr: number, counters: Set<number>, extended = false): boolean {
  const n = b.getExpressionInfo(expr);
  const operand = (child: number) => independent(child, counters, extended);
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
    case b.LoadId:
      return operand((n as b.LoadInfo).ptr);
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
  const preferMisses = target === "arm64" ? js || engine === "wago" : target === "x64" && js;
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
