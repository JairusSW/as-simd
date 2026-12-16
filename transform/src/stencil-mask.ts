import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { factoredMorphology, morphologyInputs } from "./morphology-pattern.js";
import { packedComparisonThreshold, wordThresholdFlags } from "./saturated-threshold.js";

type Stencil = number | { all: boolean; left: Stencil; right: Stencil };
type Schedule = "bits" | "packed" | "mixed" | "arm64-wago";
const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

function factor(root: Stencil): Stencil {
  if (typeof root === "number") return root;
  function leaves(value: Stencil, all: boolean): Stencil[] {
    if (typeof value === "number" || value.all !== all) return [value];
    return [...leaves(value.left, all), ...leaves(value.right, all)];
  }
  const outer = leaves(root, root.all);
  if (outer.length !== 3) return root;
  const groups: Set<number>[] = [];
  for (const stage of outer) {
    const inputs = leaves(stage, !root.all);
    if (inputs.length !== 3 || !inputs.every(input => typeof input === "number")) return root;
    groups.push(new Set(inputs as number[]));
  }
  if (groups.some(group => group.size !== 3) || new Set(groups.flatMap(group => [...group])).size !== 5) return root;
  const inputs = morphologyInputs(groups);
  if (!inputs) return root;
  return factoredMorphology<Stencil>(inputs,
    (left, right) => ({ all: !root.all, left, right }),
    (left, right) => ({ all: root.all, left, right }));
}

function wordTailMask(m: b.Module, func: number, load: number, lanes: number,
  plan: NonNullable<ReturnType<typeof packedComparisonThreshold>>): number {
  const slot = raw._BinaryenFunctionAddVar(func, b.i64);
  const flags = wordThresholdFlags(m, () => m.local.get(slot, b.i64), plan, lanes);
  const step = plan.bits - 1;
  // The multiplier puts flag i at lanes * step + i.
  let gather = 0n;
  for (let lane = 0; lane < lanes; lane++) gather |= 1n << BigInt(lane * step);
  const packed = m.i32.wrap(m.i64.shr_u(m.i64.mul(flags, m.i64.const(gather)), m.i64.const(lanes * step)));
  return m.block(null, [m.local.set(slot, load),
    m.i32.and(packed, m.i32.const((1 << lanes) - 1))], b.i32);
}

function stencilThreshold(m: b.Module, expr: number) {
  if (b.getExpressionId(expr) !== b.UnaryId) return;
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (mask.op !== b.BitmaskVecI8x16 && mask.op !== b.BitmaskVecI16x8) return;
  const plan = packedComparisonThreshold(m, mask.value);
  const byte = mask.op === b.BitmaskVecI8x16;
  const width = byte ? 8 : 16;
  if (!plan || plan.bits !== width || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything)) return;
  if (plan.cutoff >= 2 ** (plan.signed ? width - 1 : width) - 1) return;
  const min = byte ? plan.signed ? b.MinSVecI8x16 : b.MinUVecI8x16 :
    plan.signed ? b.MinSVecI16x8 : b.MinUVecI16x8;
  const max = byte ? plan.signed ? b.MaxSVecI8x16 : b.MaxUVecI8x16 :
    plan.signed ? b.MaxSVecI16x8 : b.MaxUVecI16x8;
  const lane = byte ? m.i8x16 : m.i16x8;
  const test = plan.signed ? (plan.greater ? lane.gt_s : lane.le_s) : (plan.greater ? lane.gt_u : lane.le_u);
  const classify = (input: number) => test(input, lane.splat(m.i32.const(plan.cutoff)));
  return { plan, byte, min, max, lane, classify, laneBytes: width / 8 };
}

function stencilPlan(m: b.Module, expr: number) {
  const threshold = stencilThreshold(m, expr);
  if (!threshold) return;
  const { plan, min, max, laneBytes } = threshold;
  const addresses = new Set<number>();
  let base: number | undefined;
  let pointer = 0;
  let nodes = 24;
  const read = (expr: number): Stencil | undefined => {
    if (--nodes < 0) return;
    const node = b.getExpressionInfo(expr);
    if (node.id === b.BinaryId) {
      const { op, left, right } = node as b.BinaryInfo;
      if (op !== min && op !== max) return;
      const a = read(left), c = read(right);
      if (a !== undefined && c !== undefined) return { all: (op === min) === plan.greater, left: a, right: c };
    } else if (node.id === b.LoadId) {
      const load = node as b.LoadInfo;
      if (load.type !== b.v128 || load.isAtomic || load.bytes !== 16 || b.getExpressionId(load.ptr) !== b.LocalGetId) return;
      const index = (b.getExpressionInfo(load.ptr) as b.LocalGetInfo).index;
      if (base !== undefined && base !== index) return;
      base = index;
      pointer = load.ptr;
      const address = load.offset >>> 0;
      addresses.add(address);
      return address;
    }
    return;
  };
  const stencil = read(plan.input);
  if (stencil === undefined || addresses.size < 3 || base === undefined) return;
  const factored = factor(stencil);
  const start = Math.min(...addresses);
  const last = Math.max(...addresses);
  const span = last - start;
  if (![2, 4, 8, 16].includes(span) || last > 0xffffffff - 16 ||
      [...addresses].some(address => (address - start) % laneBytes !== 0)) return;
  return { ...threshold, stencil, factored, start, span, base, pointer, addresses };
}

type StencilRow = { base: number; start: number };

function rectangleStencilPlan(m: b.Module, expr: number, reserved: ReadonlySet<number>) {
  const threshold = stencilThreshold(m, expr);
  if (!threshold || b.getExpressionId(threshold.plan.input) !== b.BinaryId) return;
  const { plan, min, max, laneBytes } = threshold;
  const { op } = b.getExpressionInfo(plan.input) as b.BinaryInfo;
  if (op !== min && op !== max) return;
  const sources = new Map<number, Set<number>>();
  const constants = new Map<number, number>();
  function displacement(expr: number, base: number): number | undefined {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.ConstId) return (node as b.ConstInfo).value as number;
    if (node.id === b.LocalGetId) return constants.get((node as b.LocalGetInfo).index);
    if (node.id !== b.LocalSetId) return;
    const set = node as b.LocalSetInfo;
    if (!set.isTee || set.index === base || reserved.has(set.index) || sources.has(set.index) ||
        b.getExpressionId(set.value) !== b.ConstId) return;
    const offset = (b.getExpressionInfo(set.value) as b.ConstInfo).value as number;
    constants.set(set.index, offset);
    return offset;
  }
  let budget = 89; // Five rows by nine columns.
  function visit(expr: number): boolean {
    if (--budget < 0) return false;
    const node = b.getExpressionInfo(expr);
    if (node.id === b.BinaryId) {
      const pair = node as b.BinaryInfo;
      return pair.op === op && visit(pair.left) && visit(pair.right);
    }
    if (node.id !== b.LoadId) return false;
    const load = node as b.LoadInfo;
    if (load.type !== b.v128 || load.bytes !== 16 || load.isAtomic) return false;
    const add = binary(load.ptr, b.AddInt32);
    const base = local(add?.left ?? load.ptr);
    if (base === undefined || constants.has(base)) return false;
    // Inlined column helpers can share an immediate through a local.tee.
    // The ordered tail refreshes those scratch locals before they are live out.
    const delta = add ? displacement(add.right, base) : 0;
    if (delta === undefined) return false;
    const offset = (load.offset >>> 0) + delta;
    if (delta < 0 || offset > 0xffffffff - 16) return false;
    let offsets = sources.get(base);
    if (!offsets) sources.set(base, offsets = new Set());
    offsets.add(offset);
    return true;
  }
  if (!visit(plan.input)) return;
  const rows: StencilRow[] = [];
  let columns: number[] | undefined;
  function row(base: number, start: number, offsets: number[]): boolean {
    if (!columns) {
      const stride = offsets[1];
      if (offsets.length < 3 || offsets.length > 9 || stride % laneBytes !== 0 ||
          offsets.some((offset, index) => offset !== index * stride)) return false;
      columns = offsets;
    } else if (offsets.length !== columns.length || offsets.some((offset, i) => offset !== columns![i])) {
      return false;
    }
    rows.push({ base, start });
    return rows.length <= 5;
  }
  for (const [base, offsets] of sources) {
    let start: number | undefined;
    let relative: number[] = [];
    for (const offset of [...offsets].sort((a, c) => a - c)) {
      if (start === undefined || offset - start > 16) {
        if (start !== undefined && !row(base, start, relative)) return;
        start = offset;
        relative = [];
      }
      relative.push(offset - start);
    }
    if (start === undefined || !row(base, start, relative)) return;
  }
  if (rows.length < 2 || !columns) return;
  const span = columns.at(-1)!;
  const all = (op === min) === plan.greater;
  return { ...threshold, op, rows, span, all, taps: columns.length, stride: columns[1] / laneBytes };
}

function rectangleMask(m: b.Module, word: number, slot: number, all: boolean, taps: number, stride: number,
  steps: number[]): number {
  const combine = all ? m.i64.and : m.i64.or;
  const read = (index: number) => m.local.get(index, b.i64);
  const slide = (index: number, lanes: number) => m.i64.shr_u(read(index), m.i64.const(lanes * stride));
  // Doubling a packed interval shares all of the overlapping reductions.
  let current = word, length = 1;
  for (let bit = (1 << (31 - Math.clz32(taps))) >> 1; bit; bit >>= 1) {
    steps.push(m.local.set(slot, combine(read(current), slide(current, length))));
    current = slot;
    length *= 2;
    if (taps & bit) {
      steps.push(m.local.set(slot, combine(read(slot), slide(word, length))));
      length++;
    }
  }
  return read(slot);
}

function renderMask(m: b.Module, stencil: Stencil, start: number, laneBytes: number, packed: number,
  wide = false): number {
  const word = wide ? m.i64 : m.i32;
  const type = wide ? b.i64 : b.i32;
  if (typeof stencil === "number") {
    const shift = (stencil - start) / laneBytes;
    const bits = m.local.get(packed, type);
    return shift ? word.shr_u(bits, word.const(shift)) : bits;
  }
  const combine = stencil.all ? word.and : word.or;
  return combine(renderMask(m, stencil.left, start, laneBytes, packed, wide),
    renderMask(m, stencil.right, start, laneBytes, packed, wide));
}

/** Move an ordered threshold across a lane-wise min/max tree. Classify the
 * input window with SIMD or SWAR, then evaluate the stencil on packed GP bits. */
export function foldStencilMask(
  m: b.Module, func: number, expr: number, schedule: Schedule, halfwordMorphologyOnly = false,
): number {
  const match = func ? stencilPlan(m, expr) : undefined;
  if (!match) return expr;
  const { plan, byte, stencil, factored, start, span, laneBytes, lane, classify, pointer } = match;
  if (byte && halfwordMorphologyOnly) return expr;
  if (halfwordMorphologyOnly || schedule === "arm64-wago") {
    if (factored === stencil) return expr;
    if (byte) {
      if (span !== 4 || plan.signed || !plan.greater || plan.cutoff >= 127 ||
          typeof stencil === "number" || stencil.all) return expr;
      schedule = "mixed";
    } else {
      if (span !== 8) return expr;
      schedule = "bits";
    }
  }
  if (schedule === "mixed" && span > 8) return expr;
  // Both reads fit exactly inside the union of the original vectors.
  // Scalar shifts cannot move any replicated tail bits into real lanes.
  const tail = span === 2 ? m.v128.load16_splat : span === 4 ? m.v128.load32_zero :
    span === 8 ? m.v128.load64_zero : m.v128.load;
  const lanes = 16 / laneBytes;
  const lo = classify(m.v128.load(start, 1, pointer));
  const tailPtr = m.copyExpression(pointer);
  let bits: number;
  if (schedule === "mixed") {
    const load = span === 2 ? m.i64.load16_u : span === 4 ? m.i64.load32_u : m.i64.load;
    const hi = wordTailMask(m, func, load(start + 16, 1, tailPtr), span / laneBytes, plan);
    bits = m.i32.or(lane.bitmask(lo), m.i32.shl(hi, m.i32.const(lanes)));
  } else {
    const hi = classify(tail(start + 16, 1, tailPtr));
    bits = schedule === "packed" && !byte ? m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(lo, hi)) :
      m.i32.or(lane.bitmask(lo), m.i32.shl(lane.bitmask(hi), m.i32.const(lanes)));
  }
  const slot = raw._BinaryenFunctionAddVar(func, b.i32);
  return m.block(null, [m.local.set(slot, bits),
    m.i32.and(renderMask(m, factored, start, laneBytes, slot), m.i32.const((1 << lanes) - 1))], b.i32);
}

export type StencilRoll = 1 | 4 | "packed" | "rows" | "rows-chain" | "rows-index" |
  `${"arm64" | "x64"}-${"js" | "wago"}`;

/** Classify adjacent blocks once and carry their packed mask into the next group. */
export function rollStencilMask(m: b.Module, func: number, body: readonly number[], count: number, saved: number,
  label: string, schedule: StencilRoll): number {
  let indexed = schedule === "rows-index";
  const rectangular = schedule === "rows" || schedule === "rows-chain" || indexed;
  const tunedWago = schedule === "arm64-wago" || schedule === "x64-wago";
  const tuned = schedule === "arm64-js" || schedule === "x64-js" || tunedWago;
  if ((rectangular || tuned ? body.length < 3 || body.length > 7 : body.length !== 3) ||
      b.getExpressionId(body[0]) !== b.StoreId ||
      m.getFeatures() & b.Features.CustomPageSizes) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 2 || store.offset || store.isAtomic) return 0;
  const truncate = binary(store.value, b.AndInt32);
  const value = truncate && constant(truncate.right, 65535) ? truncate.left :
    truncate && constant(truncate.left, 65535) ? truncate.right : store.value;
  const rectangle = rectangular || tuned ? rectangleStencilPlan(m, value, new Set([dst, count, saved])) : undefined;
  const match = rectangular || rectangle ? undefined : stencilPlan(m, value);
  const plan = rectangle ?? match;
  if (!plan) return 0;
  const { span, laneBytes, lane, classify } = plan;
  const start = match?.start ?? 0;
  const rows = rectangle?.rows ?? [{ base: match!.base, start }];
  const sources = [...new Set(rows.map(row => row.base))];
  const width = schedule === 1 ? 1 : 4;
  let packed = schedule === "packed" || !!rectangle;
  if (rectangle && tuned) {
    const { byte, plan, min, max, op, stride, taps } = rectangle;
    const byteFilter = byte && !plan.signed &&
      (rows.length === 3 && taps === 3 && op === max ||
        rows.length === 4 && (taps === 5 || taps === 9) && op === min);
    const depthFilter = !byte && plan.signed && rows.length === 4 && taps === 5 && op === max;
    if (!((byteFilter || depthFilter) && stride === 1 && sources.length === rows.length) ||
        rows.some(row => row.start !== 0)) return 0;
    indexed = schedule === "arm64-wago";
  }
  if (tuned && !rectangle) {
    const { byte, plan, stencil, factored, addresses } = match!;
    const fiveTaps = factored !== stencil && (
      byte && !plan.signed && (span === 4 || span === 16) || !byte && plan.signed && span === 8);
    const threeTaps = byte && !plan.signed && span === 2 && addresses.size === 3 &&
      typeof stencil !== "number" && [stencil.left, stencil.right].every(child =>
        typeof child === "number" ||
        child.all === stencil.all && typeof child.left === "number" && typeof child.right === "number") &&
      (typeof stencil.left === "number") !== (typeof stencil.right === "number");
    const stride = span / (addresses.size - 1);
    if (start || !(fiveTaps || threeTaps && schedule !== "x64-js") ||
        [...addresses].some(address => address % stride)) return 0;
    packed = fiveTaps || tunedWago;
  }
  if (sources.includes(dst) || rows.some(row => row.start > 0xffffffff - 16 * width) ||
      [...sources, dst].some(cursor => cursor === count || cursor === saved)) return 0;
  const steps = new Map(sources.map(source => [source, 16]));
  steps.set(dst, 2);
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const step = steps.get(set.index);
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || step === undefined || !add || local(add.left) !== set.index || !constant(add.right, step)) return 0;
    steps.delete(set.index);
  }
  if (steps.size) return 0;

  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const get = (index: number) => m.local.get(index, b.i32);
  const limit = slot(b.i64);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const end = (cursor: number, stride: number) => m.i64.add(wide(cursor), m.i64.mul(wide(count), m.i64.const(stride)));
  const ends = sources.map(base => ({
    base, slot: slot(b.i64), halo: Math.max(...rows.filter(row => row.base === base).map(row => row.start)) + span,
  }));
  const fits = (ptr: number) => m.i64.le_u(ptr, m.local.get(limit, b.i64));
  const ready = ends.reduce((guard, { base, slot }) => m.i32.and(fits(m.local.get(slot, b.i64)),
    m.i32.and(guard, m.i32.or(m.i32.le_u(get(dst), get(base)), m.i64.le_u(m.local.get(slot, b.i64), wide(dst))))),
  fits(end(dst, 2)));
  const lanes = 16 / laneBytes;
  const carry = slot(b.i32);
  const index = indexed ? slot(b.i32) : 0;
  const stop = indexed ? slot(b.i32) : 0;
  const rowAddress = (base: number) => indexed ? m.i32.add(get(base), get(index)) : get(base);
  const output = () => indexed ? m.i32.add(get(dst), m.i32.shr_u(get(index), m.i32.const(3))) : get(dst);
  const predicate = (block: number) => {
    let loads = rows.map(row => m.v128.load(row.start + block * 16, 1, rowAddress(row.base)));
    if (!rectangle) return classify(loads[0]);
    const combine = (left: number, right: number) => raw._BinaryenBinary(m.ptr, rectangle.op, left, right);
    if (schedule === "rows-chain") return classify(loads.reduce(combine));
    while (loads.length > 1) {
      const pairs: number[] = [];
      for (let i = 0; i < loads.length; i += 2) {
        pairs.push(i + 1 < loads.length ? combine(loads[i], loads[i + 1]) : loads[i]);
      }
      loads = pairs;
    }
    return classify(loads[0]);
  };
  const seed = m.local.set(carry, lane.bitmask(predicate(0)));
  const group: number[] = [];
  const partial = rectangle ? slot(b.i64) : 0;
  const evaluate = (word: number, wide: boolean) => rectangle ?
    rectangleMask(m, word, partial, rectangle.all, rectangle.taps, rectangle.stride, group) :
    renderMask(m, match!.factored, start, laneBytes, word, wide);
  if (packed) {
    const word = slot(b.i64);
    if (lanes === 8) {
      const pairs = [slot(b.i32), slot(b.i32)];
      for (let i = 0; i < pairs.length; i++) {
        const a = predicate(i * 2 + 1), c = predicate(i * 2 + 2);
        group.push(m.local.set(pairs[i], m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(a, c))));
      }
      group.push(m.local.set(word, m.i64.or(wide(carry),
        m.i64.or(m.i64.shl(wide(pairs[0]), m.i64.const(8)), m.i64.shl(wide(pairs[1]), m.i64.const(24))))));
      // Scatter four byte masks into the low bytes of four u16 outputs.
      // Discard halo bits before extending the two pairs and then each byte.
      const bits = () => m.local.get(word, b.i64);
      const spread = (shift: number, mask: bigint) =>
        m.i64.and(m.i64.or(bits(), m.i64.shl(bits(), m.i64.const(shift))), m.i64.const(mask));
      group.push(m.local.set(word, m.i64.extend_u(m.i32.wrap(evaluate(word, true)))),
        m.local.set(word, spread(16, 0x0000ffff0000ffffn)),
        m.i64.store(0, store.align, output(), spread(8, 0x00ff00ff00ff00ffn)),
        m.local.set(carry, m.i32.shr_u(get(pairs[1]), m.i32.const(8))));
    } else {
      const flags = [carry, slot(b.i32), slot(b.i32), slot(b.i32), slot(b.i32)];
      for (let i = 1; i < flags.length; i++) group.push(m.local.set(flags[i], lane.bitmask(predicate(i))));
      for (let i = 0; i < width; i += 2) {
        const pair = m.i64.or(wide(flags[i]), m.i64.or(
          m.i64.shl(wide(flags[i + 1]), m.i64.const(16)), m.i64.shl(wide(flags[i + 2]), m.i64.const(32))));
        group.push(m.local.set(word, pair));
        group.push(m.i32.store(i * 2, store.align, output(), m.i32.wrap(evaluate(word, true))));
      }
      group.push(m.local.set(carry, get(flags[width])));
    }
  } else {
    const flags = [carry, ...Array.from({ length: width }, () => slot(b.i32))];
    const word = slot(b.i32);
    // Split the loads from the GP work to expose independent comparisons.
    for (let i = 1; i <= width; i++) group.push(m.local.set(flags[i], lane.bitmask(predicate(i))));
    for (let i = 0; i < width; i++) {
      group.push(m.local.set(word, m.i32.or(get(flags[i]), m.i32.shl(get(flags[i + 1]), m.i32.const(lanes)))));
      const bits = evaluate(word, false);
      group.push(m.i32.store16(i * 2, store.align, get(dst), lanes === 16 ? bits : m.i32.and(bits, m.i32.const(255))));
    }
    group.push(m.local.set(carry, get(flags[width])));
  }
  const hasGroup = () => m.i32.gt_u(get(count), m.i32.const(width));
  const before: number[] = [], after: number[] = [];
  if (indexed) {
    // The guarded input span fits in memory32 including the halo, so
    // the shared offset cannot wrap. Restore all cursors for the tail.
    before.push(m.local.set(index, m.i32.const(0)),
      m.local.set(stop, m.i32.shl(m.i32.sub(get(count), m.i32.const(width)), m.i32.const(4))));
    group.push(m.local.set(index, m.i32.add(get(index), m.i32.const(width * 16))),
      m.br(label, m.i32.lt_u(get(index), get(stop))));
    after.push(...sources.map(src => m.local.set(src, rowAddress(src))),
      m.local.set(dst, output()), m.local.set(count, m.i32.sub(get(count), m.i32.shr_u(get(index), m.i32.const(4)))));
  } else {
    group.push(...sources.map(src => m.local.set(src, m.i32.add(get(src), m.i32.const(width * 16)))),
      m.local.set(dst, m.i32.add(get(dst), m.i32.const(width * 2))),
      m.local.set(count, m.i32.sub(get(count), m.i32.const(width))),
      m.br(label, hasGroup()));
  }
  // With at least one block left, the last carried load is always a full
  // block. The original loop handles the exact tail and all unsafe spans.
  return m.if(hasGroup(), m.block(null, [
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    ...ends.map(({ base, slot, halo }) => m.local.set(slot, m.i64.add(end(base, 16), m.i64.const(halo)))),
    m.if(ready, m.block(null, [...before, seed, m.loop(label, m.block(null, group)), ...after])),
  ]));
}
