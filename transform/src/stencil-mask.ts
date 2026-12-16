import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { factoredMorphology, morphologyInputs } from "./morphology-pattern.js";
import { packedComparisonThreshold, wordThresholdFlags } from "./saturated-threshold.js";

type Stencil = number | { all: boolean; left: Stencil; right: Stencil };
type Schedule = "bits" | "packed" | "mixed" | "arm64-wago";
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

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

function stencilPlan(m: b.Module, expr: number) {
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
  const laneBytes = width / 8;
  if (![2, 4, 8, 16].includes(span) || last > 0xffffffff - 16 ||
      [...addresses].some(address => (address - start) % laneBytes !== 0)) return;
  const lane = byte ? m.i8x16 : m.i16x8;
  const test = plan.signed ? (plan.greater ? lane.gt_s : lane.le_s) : (plan.greater ? lane.gt_u : lane.le_u);
  const classify = (input: number) => test(input, lane.splat(m.i32.const(plan.cutoff)));
  return { plan, byte, stencil, factored, start, span, laneBytes, lane, classify, base, pointer, addresses };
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

export type StencilRoll = 1 | 4 | "packed" | "arm64-js" | "x64-js" | "wago";

/** Classify adjacent blocks once and carry their packed mask into the next group. */
export function rollStencilMask(m: b.Module, func: number, body: readonly number[], count: number, saved: number,
  label: string, schedule: StencilRoll): number {
  if (body.length !== 3 || b.getExpressionId(body[0]) !== b.StoreId ||
      m.getFeatures() & b.Features.CustomPageSizes) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 2 || store.offset || store.isAtomic) return 0;
  const truncate = binary(store.value, b.AndInt32);
  const value = truncate && constant(truncate.right, 65535) ? truncate.left :
    truncate && constant(truncate.left, 65535) ? truncate.right : store.value;
  const match = stencilPlan(m, value);
  if (!match) return 0;
  const { base: src, start, span, laneBytes, lane, classify, factored } = match;
  const width = schedule === 1 ? 1 : 4;
  let packed = schedule === "packed";
  if (schedule === "arm64-js" || schedule === "x64-js" || schedule === "wago") {
    const { byte, plan, stencil, addresses } = match;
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
    packed = fiveTaps || schedule === "wago";
  }
  if (src === dst || start > 0xffffffff - 16 * width ||
      [src, dst].some(cursor => cursor === count || cursor === saved)) return 0;
  const steps = new Map([[src, 16], [dst, 2]]);
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const step = steps.get(set.index);
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || step === undefined || !add || local(add.left) !== set.index || !constant(add.right, step)) return 0;
    steps.delete(set.index);
  }

  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const get = (index: number) => m.local.get(index, b.i32);
  const limit = slot(b.i64), inputEnd = slot(b.i64);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const end = (cursor: number, stride: number) => m.i64.add(wide(cursor), m.i64.mul(wide(count), m.i64.const(stride)));
  const ready = m.i32.and(m.i64.le_u(m.local.get(inputEnd, b.i64), m.local.get(limit, b.i64)),
    m.i32.and(m.i64.le_u(end(dst, 2), m.local.get(limit, b.i64)),
      m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(m.local.get(inputEnd, b.i64), wide(dst)))));
  const lanes = 16 / laneBytes;
  const carry = slot(b.i32);
  const predicate = (index: number) => classify(m.v128.load(start + index * 16, 1, get(src)));
  const seed = m.local.set(carry, lane.bitmask(predicate(0)));
  const group: number[] = [];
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
      group.push(m.local.set(word, m.i64.extend_u(m.i32.wrap(renderMask(m, factored, start, laneBytes, word, true)))),
        m.local.set(word, spread(16, 0x0000ffff0000ffffn)),
        m.i64.store(0, store.align, get(dst), spread(8, 0x00ff00ff00ff00ffn)),
        m.local.set(carry, m.i32.shr_u(get(pairs[1]), m.i32.const(8))));
    } else {
      const flags = [carry, slot(b.i32), slot(b.i32), slot(b.i32), slot(b.i32)];
      for (let i = 1; i < flags.length; i++) group.push(m.local.set(flags[i], lane.bitmask(predicate(i))));
      for (let i = 0; i < width; i += 2) {
        const pair = m.i64.or(wide(flags[i]), m.i64.or(
          m.i64.shl(wide(flags[i + 1]), m.i64.const(16)), m.i64.shl(wide(flags[i + 2]), m.i64.const(32))));
        group.push(m.local.set(word, pair),
          m.i32.store(i * 2, store.align, get(dst), m.i32.wrap(renderMask(m, factored, start, laneBytes, word, true))));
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
      const bits = renderMask(m, factored, start, laneBytes, word);
      group.push(m.i32.store16(i * 2, store.align, get(dst), lanes === 16 ? bits : m.i32.and(bits, m.i32.const(255))));
    }
    group.push(m.local.set(carry, get(flags[width])));
  }
  const hasGroup = () => m.i32.gt_u(get(count), m.i32.const(width));
  group.push(m.local.set(src, m.i32.add(get(src), m.i32.const(width * 16))),
    m.local.set(dst, m.i32.add(get(dst), m.i32.const(width * 2))),
    m.local.set(count, m.i32.sub(get(count), m.i32.const(width))),
    m.br(label, hasGroup()));
  // With at least one block left, the last carried load is always a full
  // block. The original loop handles the exact tail and all unsafe spans.
  return m.if(hasGroup(), m.block(null, [
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.local.set(inputEnd, m.i64.add(end(src, 16), m.i64.const(start + span))),
    m.if(ready, m.block(null, [seed, m.loop(label, m.block(null, group))])),
  ]));
}
