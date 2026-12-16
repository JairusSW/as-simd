import b from "assemblyscript/binaryen";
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

/** Move an ordered threshold across a lane-wise min/max tree. Classify the
 * input window with SIMD or SWAR, then evaluate the stencil on packed GP bits. */
export function foldStencilMask(
  m: b.Module, func: number, expr: number, schedule: Schedule, halfwordMorphologyOnly = false,
): number {
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (!func || mask.id !== b.UnaryId || (mask.op !== b.BitmaskVecI8x16 && mask.op !== b.BitmaskVecI16x8)) return expr;
  const plan = packedComparisonThreshold(m, mask.value);
  const byte = mask.op === b.BitmaskVecI8x16;
  if (byte && halfwordMorphologyOnly) return expr;
  const width = byte ? 8 : 16;
  if (!plan || plan.bits !== width || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything)) return expr;
  if (plan.cutoff >= 2 ** (plan.signed ? width - 1 : width) - 1) return expr;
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
  if (stencil === undefined || addresses.size < 3) return expr;
  const factored = factor(stencil);
  const start = Math.min(...addresses);
  const last = Math.max(...addresses);
  const span = last - start;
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
  const laneBytes = width / 8;
  if (![2, 4, 8, 16].includes(span) || last > 0xffffffff - 16 ||
      [...addresses].some(address => (address - start) % laneBytes !== 0)) return expr;

  // Both reads fit exactly inside the union of the original vectors.
  // Scalar shifts cannot move any replicated tail bits into real lanes.
  const tail = span === 2 ? m.v128.load16_splat : span === 4 ? m.v128.load32_zero :
    span === 8 ? m.v128.load64_zero : m.v128.load;
  const lane = byte ? m.i8x16 : m.i16x8;
  const lanes = 16 / laneBytes;
  const test = plan.signed ? (plan.greater ? lane.gt_s : lane.le_s) : (plan.greater ? lane.gt_u : lane.le_u);
  const classify = (input: number) => test(input, lane.splat(m.i32.const(plan.cutoff)));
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
  const render = (value: Stencil): number => {
    if (typeof value === "number") {
      const shift = (value - start) / laneBytes;
      const word = m.local.get(slot, b.i32);
      return shift ? m.i32.shr_u(word, m.i32.const(shift)) : word;
    }
    const combine = value.all ? m.i32.and : m.i32.or;
    return combine(render(value.left), render(value.right));
  };
  return m.block(null, [m.local.set(slot, bits),
    m.i32.and(render(factored), m.i32.const((1 << lanes) - 1))], b.i32);
}
