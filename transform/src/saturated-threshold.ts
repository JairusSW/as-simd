import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

const families = [
  { bits: 8, signed: true, add: b.AddSatSVecI8x16, sub: b.SubSatSVecI8x16,
    high: [b.GtSVecI8x16, b.LeSVecI8x16], low: [b.GeSVecI8x16, b.LtSVecI8x16] },
  { bits: 8, signed: false, add: b.AddSatUVecI8x16, sub: b.SubSatUVecI8x16,
    high: [b.GtUVecI8x16, b.LeUVecI8x16], low: [b.GeUVecI8x16, b.LtUVecI8x16] },
  { bits: 16, signed: true, add: b.AddSatSVecI16x8, sub: b.SubSatSVecI16x8,
    high: [b.GtSVecI16x8, b.LeSVecI16x8], low: [b.GeSVecI16x8, b.LtSVecI16x8] },
  { bits: 16, signed: false, add: b.AddSatUVecI16x8, sub: b.SubSatUVecI16x8,
    high: [b.GtUVecI16x8, b.LeUVecI16x8], low: [b.GeUVecI16x8, b.LtUVecI16x8] },
] as const;

const comparisons = new Map<number, { family: typeof families[number]; high: boolean }>();
for (const family of families) {
  for (const op of family.high) comparisons.set(op, { family, high: true });
  for (const op of family.low) comparisons.set(op, { family, high: false });
}

export function translateSaturatedThreshold(bits: 8 | 16, signed: boolean,
  crossesAbove: boolean, cutoff: number, offset: number, subtract: boolean): number | undefined {
  const half = 2 ** (bits - 1);
  const laneValue = (raw: number) => {
    const value = raw & (2 * half - 1);
    return signed && value >= half ? value - 2 * half : value;
  };
  const threshold = laneValue(cutoff);
  const first = (signed ? -half : 0) + Number(!crossesAbove);
  const last = (signed ? half : 2 * half) - 1 - Number(crossesAbove);
  const adjusted = threshold + (subtract ? laneValue(offset) : -laneValue(offset));
  // Interior cutoffs split the same two sets before or after clipping.
  // An endpoint can make the result constant, so leave its evaluation intact.
  return threshold >= first && threshold <= last && adjusted >= first && adjusted <= last ? adjusted : undefined;
}

export function foldSaturatedThreshold(m: b.Module, expr: number): number {
  const cmp = b.getExpressionInfo(expr) as b.BinaryInfo;
  const match = comparisons.get(cmp.op);
  if (!match) return expr;
  const { family, high } = match;
  const { bits, signed } = family;
  const right = integerSplat(m, cmp.right, bits);
  const cutoff = right ?? integerSplat(m, cmp.left, bits);
  if (cutoff === undefined) return expr;
  const original = right === undefined ? cmp.right : cmp.left;
  let input = original, threshold = cutoff;
  for (;;) {
    const value = b.getExpressionInfo(input) as b.BinaryInfo;
    if (value.id !== b.BinaryId || (value.op !== family.add && value.op !== family.sub)) break;
    const subtract = value.op === family.sub;
    const rhs = integerSplat(m, value.right, bits);
    const offset = rhs ?? (subtract ? undefined : integerSplat(m, value.left, bits));
    if (offset === undefined) break;
    const adjusted = translateSaturatedThreshold(bits, signed, right === undefined ? !high : high,
      threshold, offset, subtract);
    if (adjusted === undefined) break;
    threshold = adjusted;
    input = rhs === undefined ? value.right : value.left;
  }
  if (input === original) return expr;
  const bound = (bits === 8 ? m.i8x16 : m.i16x8).splat(m.i32.const(threshold));
  return right === undefined ? raw._BinaryenBinary(m.ptr, cmp.op, bound, input)
    : raw._BinaryenBinary(m.ptr, cmp.op, input, bound);
}
