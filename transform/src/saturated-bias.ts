import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

type Lane = { bits: 8 | 16; signed: boolean; add: number; sub: number };

const lanes = [
  { bits: 8, signed: true, add: b.AddSatSVecI8x16, sub: b.SubSatSVecI8x16 },
  { bits: 8, signed: false, add: b.AddSatUVecI8x16, sub: b.SubSatUVecI8x16 },
  { bits: 16, signed: true, add: b.AddSatSVecI16x8, sub: b.SubSatSVecI16x8 },
  { bits: 16, signed: false, add: b.AddSatUVecI16x8, sub: b.SubSatUVecI16x8 },
] as const;
const saturating = new Map<number, Lane>();
for (const lane of lanes) {
  saturating.set(lane.add, lane);
  saturating.set(lane.sub, lane);
}

export function laneValue(bits: 8 | 16, signed: boolean, raw: number): number {
  const signBit = 2 ** (bits - 1);
  const value = raw & (2 * signBit - 1);
  return signed && value >= signBit ? value - 2 * signBit : value;
}

export function saturatedOffset(m: b.Module, expr: number, lane: Lane) {
  const value = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (value.id !== b.BinaryId || (value.op !== lane.add && value.op !== lane.sub)) return;
  const subtract = value.op === lane.sub;
  const right = integerSplat(m, value.right, lane.bits);
  const immediate = right ?? (subtract ? undefined : integerSplat(m, value.left, lane.bits));
  if (immediate === undefined) return;
  const offset = laneValue(lane.bits, lane.signed, immediate);
  return { input: right === undefined ? value.right : value.left, amount: subtract ? -offset : offset,
    immediate, subtract };
}

type Step = { op: "add_sat" | "sub_sat" | "min" | "max" | "add"; value: number };
type Plan = { steps: Step[] } | { constant: number };

/** Compose the clipped translations from the innermost operation out. */
export function saturatedBias(bits: 8 | 16, signed: boolean, offsets: readonly number[],
  maximumOperations = offsets.length - 1): Plan | undefined {
  if (!offsets.length || maximumOperations < 1) return;
  const sign = 2 ** (bits - 1);
  const min = signed ? -sign : 0;
  const max = (signed ? sign : 2 * sign) - 1;
  const clip = (value: number) => Math.min(max, Math.max(min, value));
  let lower = min, upper = max, delta = 0;
  for (let i = offsets.length - 1; i >= 0; --i) {
    const offset = offsets[i];
    lower = clip(lower + offset);
    upper = clip(upper + offset);
    delta += offset;
  }
  if (lower === upper) return { constant: lower };
  // The images of the domain endpoints and the accumulated translation
  // determine the whole function. When saturation alone yields those
  // endpoints, the chain needs only a single offset.
  if (lower === clip(min + delta) && upper === clip(max + delta)) {
    if (delta === 0) return { steps: [] };
    if (delta >= min && delta <= max) return { steps: [{ op: "add_sat", value: delta }] };
    if (-delta >= min && -delta <= max) return { steps: [{ op: "sub_sat", value: -delta }] };
  }
  // Clamp in the input domain so the final translation stays in range.
  // Even a delta too large for a signed lane can use a wrapping add here.
  const steps: Step[] = [];
  if (lower - delta > min) steps.push({ op: "max", value: lower - delta });
  if (upper - delta < max) steps.push({ op: "min", value: upper - delta });
  if (delta !== 0) steps.push({ op: "add", value: delta });
  return steps.length <= maximumOperations ? { steps } : undefined;
}

export function foldSaturatedBias(m: b.Module, expr: number): number {
  const lane = saturating.get((b.getExpressionInfo(expr) as b.BinaryInfo).op);
  if (!lane) return expr;
  let base = expr;
  const offsets: number[] = [];
  for (;;) {
    const step = saturatedOffset(m, base, lane);
    if (!step) break;
    offsets.push(step.amount);
    base = step.input;
  }
  const plan = saturatedBias(lane.bits, lane.signed, offsets);
  if (!plan) return expr;
  const v = lane.bits === 8 ? m.i8x16 : m.i16x8;
  const splat = (value: number) => v.splat(m.i32.const(value));
  if ("constant" in plan) return m.block(null, [m.drop(base), splat(plan.constant)], b.v128);
  const ops = lane.signed ? {
    add_sat: v.add_saturate_s, sub_sat: v.sub_saturate_s, min: v.min_s, max: v.max_s, add: v.add,
  } : {
    add_sat: v.add_saturate_u, sub_sat: v.sub_saturate_u, min: v.min_u, max: v.max_u, add: v.add,
  };
  return plan.steps.reduce((value, step) => ops[step.op](value, splat(step.value)), base);
}

const channelLanes = lanes.map(lane => ({
  ...lane,
  min: lane.bits === 8 ? lane.signed ? b.MinSVecI8x16 : b.MinUVecI8x16 :
    lane.signed ? b.MinSVecI16x8 : b.MinUVecI16x8,
  max: lane.bits === 8 ? lane.signed ? b.MaxSVecI8x16 : b.MaxUVecI8x16 :
    lane.signed ? b.MaxSVecI16x8 : b.MaxUVecI16x8,
}));

type ChannelBiasMode = "all" | "byte-translation" | "clamp";

export function channelBiasMode(): ChannelBiasMode | undefined {
  const setting = process.env["AS_SIMD_CHANNEL_BIAS"];
  if (setting === "1") return "all";
  if (setting !== "measured") return;
  if (simdTarget() !== "arm64") return;
  const engine = process.env["AS_SIMD_ENGINE"];
  if (engine === "v8") return "byte-translation";
  if (engine === "jsc" || engine === "wago") return "clamp";
  return;
}

/** Expose constants assembled by inlined color and audio helpers. */
export function exposeChannelBiasInputs(m: b.Module, mode: ChannelBiasMode): void {
  class ChannelInputs extends ExpressionRewriter {
    private translations = 0;
    private clamps = 0;

    runFunction(func: number): void {
      this.translations = 0;
      this.clamps = 0;
      super.runFunction(func);
      const candidate = mode === "clamp" ? this.translations > 0 && this.clamps > 0 :
        this.translations > 0 && this.translations + this.clamps > 1;
      if (candidate)
        this.module.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals", "vacuum"]);
    }

    protected rewrite(expr: number): number {
      if (b.getExpressionId(expr) !== b.BinaryId) return expr;
      const { op } = b.getExpressionInfo(expr) as b.BinaryInfo;
      const translation = saturating.get(op);
      if (translation && (mode !== "byte-translation" || translation.bits === 8 && !translation.signed))
        this.translations++;
      else if (mode !== "byte-translation" && channelLanes.some(lane => op === lane.min || op === lane.max))
        this.clamps++;
      return expr;
    }
  }
  new ChannelInputs(m).run();
}

export function channelValues(m: b.Module, expr: number, lane: Pick<Lane, "bits" | "signed">): number[] | undefined {
  const immediate = integerSplat(m, expr, lane.bits);
  if (immediate !== undefined) return Array(128 / lane.bits).fill(laneValue(lane.bits, lane.signed, immediate));
  const value = b.getExpressionInfo(immutableConstantInput(m, expr)) as b.ConstInfo;
  if (value.id !== b.ConstId || !Array.isArray(value.value) || value.value.length !== 16) return;
  const bytes = value.value as number[];
  return Array.from({ length: 128 / lane.bits }, (_, i) =>
    laneValue(lane.bits, lane.signed, lane.bits === 8 ? bytes[i] : bytes[2 * i] | (bytes[2 * i + 1] << 8)));
}

export function channelConstant(m: b.Module, bits: 8 | 16, values: number[]): number {
  return m.v128.const(bits === 8 ? values.map(value => value & 255) :
    values.flatMap(value => [value & 255, (value >>> 8) & 255]));
}

export type ChannelStage = {
  op: "add_sat" | "sub_sat" | "min" | "max";
  values: number[];
};

/** Return each lane's translation and the images of its two endpoints. */
export function channelBiasChain(m: b.Module, expr: number, format?: Pick<Lane, "bits" | "signed">) {
  const info = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (info.id !== b.BinaryId) return;
  const { op } = info;
  const lane = channelLanes.find(lane => (!format || lane.bits === format.bits && lane.signed === format.signed) &&
    (op === lane.add || op === lane.sub || op === lane.min || op === lane.max));
  if (!lane) return;
  const stages: ChannelStage[] = [];
  let base = expr;
  for (;;) {
    const step = b.getExpressionInfo(base) as b.BinaryInfo;
    if (step.id !== b.BinaryId ||
        (step.op !== lane.add && step.op !== lane.sub && step.op !== lane.min && step.op !== lane.max)) break;
    const right = channelValues(m, step.right, lane);
    const values = right ?? (step.op === lane.sub ? undefined : channelValues(m, step.left, lane));
    if (!values) break;
    const operation = step.op === lane.add ? "add_sat" : step.op === lane.sub ? "sub_sat" :
      step.op === lane.min ? "min" : "max";
    stages.push({ op: operation, values });
    base = right ? step.left : step.right;
  }
  if (!stages.length) return;

  return { lane, base, ...summarizeChannels(lane.bits, lane.signed, stages) };
}

export function summarizeChannels(bits: 8 | 16, signed: boolean, stages: ChannelStage[]) {
  const min = signed ? -(2 ** (bits - 1)) : 0;
  const max = 2 ** bits + min - 1;
  const clip = (value: number) => Math.min(max, Math.max(min, value));
  const channels = stages[0].values.map((_, i) => {
    let lower = min, upper = max, delta = 0;
    for (let j = stages.length - 1; j >= 0; --j) {
      const { op, values } = stages[j];
      const bound = values[i];
      if (op === "min") {
        lower = Math.min(lower, bound);
        upper = Math.min(upper, bound);
      } else if (op === "max") {
        lower = Math.max(lower, bound);
        upper = Math.max(upper, bound);
      } else {
        const shift = op === "sub_sat" ? -bound : bound;
        lower = clip(lower + shift);
        upper = clip(upper + shift);
        delta += shift;
      }
    }
    return { lower, upper, delta };
  });
  const hasClamp = stages.some(stage => stage.op === "min" || stage.op === "max");
  const perChannel = stages.some(({ values }) => values.some(value => value !== values[0]));
  return { channels, min, max, perChannel, hasClamp, length: stages.length };
}

/** Compose per-channel saturation and clipping without splitting the vector. */
export function foldChannelClippedBias(m: b.Module, expr: number, mode: ChannelBiasMode = "all"): number {
  const chain = channelBiasChain(m, expr);
  if (!chain || !chain.perChannel || chain.length < 2) return expr;
  let { base } = chain;
  const { lane, channels, min, max } = chain;
  if (mode === "clamp" && !chain.hasClamp ||
      mode === "byte-translation" && (chain.hasClamp || lane.bits !== 8 || lane.signed)) return expr;
  const clip = (value: number) => Math.min(max, Math.max(min, value));
  const vector = (values: number[]) => channelConstant(m, lane.bits, values);
  if (channels.every(({ lower, upper }) => lower === upper))
    return m.block(null, [m.drop(base), vector(channels.map(ch => ch.lower))], b.v128);
  const v = lane.bits === 8 ? m.i8x16 : m.i16x8;
  const amounts = channels.map(({ delta }) => delta);
  if (channels.every(({ lower, upper, delta }) => lower === clip(min + delta) && upper === clip(max + delta))) {
    if (amounts.every(delta => delta === 0)) return base;
    const fits = (delta: number) => delta >= min && delta <= max;
    if (amounts.every(fits))
      return lane.signed ? v.add_saturate_s(base, vector(amounts)) : v.add_saturate_u(base, vector(amounts));
    if (amounts.every(delta => fits(-delta))) {
      const subtract = vector(amounts.map(value => -value));
      return lane.signed ? v.sub_saturate_s(base, subtract) : v.sub_saturate_u(base, subtract);
    }
  }

  if (mode === "byte-translation") return expr;
  // Move the clip into the input domain. The following wrapping add
  // gives the exact bits even when the combined translation is too wide.
  const lower = channels.map(ch => ch.lower === ch.upper ? min : Math.max(min, ch.lower - ch.delta));
  const upper = channels.map(ch => ch.lower === ch.upper ? min : Math.min(max, ch.upper - ch.delta));
  const biases = channels.map(ch => ch.lower === ch.upper ? ch.lower - min : ch.delta);
  const useLower = lower.some(value => value !== min);
  const useUpper = upper.some(value => value !== max);
  const useAdd = biases.some(value => value !== 0);
  if (Number(useLower) + Number(useUpper) + Number(useAdd) >= chain.length) return expr;
  if (useLower) base = lane.signed ? v.max_s(base, vector(lower)) : v.max_u(base, vector(lower));
  if (useUpper) base = lane.signed ? v.min_s(base, vector(upper)) : v.min_u(base, vector(upper));
  return useAdd ? v.add(base, vector(biases)) : base;
}
