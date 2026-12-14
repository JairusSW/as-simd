import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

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
