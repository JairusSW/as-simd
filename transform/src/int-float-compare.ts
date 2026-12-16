import b from "assemblyscript/binaryen";
import { infinity, signedDyadic, signedRank, signBit, type Format } from "./float-bits.js";

type Conversion = { width: 32 | 64; signed: boolean; vector: boolean };
export type IntegerFloatComparisonMode = boolean | "scalar" | "no-signed-vector-f32";
const convert = new Map<number, Conversion>([
  [b.ConvertSInt32ToFloat32, { width: 32, signed: true, vector: false }],
  [b.ConvertUInt32ToFloat32, { width: 32, signed: false, vector: false }],
  [b.ConvertSInt64ToFloat32, { width: 64, signed: true, vector: false }],
  [b.ConvertUInt64ToFloat32, { width: 64, signed: false, vector: false }],
  [b.ConvertSInt32ToFloat64, { width: 32, signed: true, vector: false }],
  [b.ConvertUInt32ToFloat64, { width: 32, signed: false, vector: false }],
  [b.ConvertSInt64ToFloat64, { width: 64, signed: true, vector: false }],
  [b.ConvertUInt64ToFloat64, { width: 64, signed: false, vector: false }],
  [b.ConvertSVecI32x4ToVecF32x4, { width: 32, signed: true, vector: true }],
  [b.ConvertUVecI32x4ToVecF32x4, { width: 32, signed: false, vector: true }],
  [b.ConvertLowSVecI32x4ToVecF64x2, { width: 32, signed: true, vector: true }],
  [b.ConvertLowUVecI32x4ToVecF64x2, { width: 32, signed: false, vector: true }],
]);

export function readIntegerConversion(ref: number): (Conversion & { input: number }) | undefined {
  const node = b.getExpressionInfo(ref) as b.UnaryInfo;
  if (node.id !== b.UnaryId) return;
  const conversion = convert.get(node.op);
  return conversion && { ...conversion, input: node.value };
}

type Interval = readonly [lo: bigint, hi: bigint];

/** For a monotone integer-to-float conversion, the exact midpoint of
 * the adjacent floating-point results is the only rounding boundary.
 * Take its integer ceiling, advancing an exact tie when it rounds down. */
function firstInteger(format: Format, rank: bigint, strict: boolean, domain: Interval): bigint {
  const inf = infinity(format);
  if (strict && rank === inf) return domain[1] + 1n;
  const upper = strict ? rank + 1n : rank;
  if (upper === -inf) return domain[0];
  const a = signedDyadic(upper - 1n, format), c = signedDyadic(upper, format);
  const exponent = Math.min(a.exponent, c.exponent);
  const sum = (a.mantissa << BigInt(a.exponent - exponent)) + (c.mantissa << BigInt(c.exponent - exponent));
  const shift = BigInt(exponent - 1);
  const floor = shift >= 0n ? sum << shift : sum >> -shift;
  const exact = shift >= 0n || (floor << -shift) === sum;
  return exact && (upper & 1n) === 0n ? floor : floor + 1n;
}

function interval(format: Format, bits: bigint, predicate: number, domain: Interval): Interval {
  const rank = signedRank(bits, signBit(format));
  const [min, max] = domain;
  const inf = infinity(format);
  if (rank < -inf || rank > inf) return [1n, 0n];
  const lo = predicate < 2 ? min : firstInteger(format, rank, predicate === 2, domain);
  const hi = predicate === 2 || predicate === 3 ? max : firstInteger(format, rank, predicate !== 0, domain) - 1n;
  return [lo < min ? min : lo, hi > max ? max : hi];
}

export function emitIntegerFloatComparison(m: b.Module, format: Format, conversion: Conversion & { input: number },
  constants: readonly bigint[], predicate: number): number {
  const domain = integerDomain(conversion);
  return emitIntegerRanges(m, format, conversion, domain, constants.map(value => interval(format, value, predicate, domain)), predicate === 5);
}

function integerDomain({ width, signed }: Conversion): Interval {
  const sign = 1n << BigInt(width - 1);
  return signed ? [-sign, sign - 1n] : [0n, 2n * sign - 1n];
}

export function emitIntegerFloatIntersection(m: b.Module, format: Format, conversion: Conversion & { input: number },
  left: { values: readonly bigint[]; predicate: number }, right: { values: readonly bigint[]; predicate: number }): number {
  const domain = integerDomain(conversion);
  const comparisons = left.values.map((value, lane): Interval => {
    const [a, b] = interval(format, value, left.predicate, domain);
    const [c, d] = interval(format, right.values[lane], right.predicate, domain);
    return [a > c ? a : c, b < d ? b : d];
  });
  return emitIntegerRanges(m, format, conversion, domain, comparisons, false);
}

function emitIntegerRanges(m: b.Module, format: Format, conversion: Conversion & { input: number },
  [min, max]: Interval, comparisons: readonly Interval[], invert: boolean): number {
  const { width, signed, vector, input } = conversion;
  const vectorLiteral = (values: readonly bigint[]) => {
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    values.forEach((word, lane) => view.setUint32(lane * 4, Number(BigInt.asUintN(32, word)), true));
    return m.v128.const([...bytes]);
  };
  const constant = (value: boolean) => m.block(null, [m.drop(input),
    vector ? vectorLiteral(new Array<bigint>(4).fill(value ? -1n : 0n)) : m.i32.const(Number(value))], vector ? b.v128 : b.i32);
  const empty = ([lo, hi]: Interval) => lo > hi;
  if (comparisons.every(empty)) return constant(invert);
  if (comparisons.every(([lo, hi]) => lo === min && hi === max)) return constant(!invert);

  const lanes = comparisons.map(pair => empty(pair) ? [min, min] as const : pair);
  const integer = vector ? m.i32x4 : width === 32 ? m.i32 : m.i64;
  const imm = (values: readonly bigint[]) => vector ? vectorLiteral(values) :
    width === 32 ? m.i32.const(Number(BigInt.asIntN(32, values[0]))) : m.i64.const(BigInt.asIntN(64, values[0]));
  const lower = imm(lanes.map(([lo]) => lo)), upper = imm(lanes.map(([, hi]) => hi));
  let mask: number;
  if (lanes.every(([lo, hi]) => lo === hi)) mask = integer.eq(input, lower);
  else if (lanes.every(([lo]) => lo === min)) mask = signed ? integer.le_s(input, upper) : integer.le_u(input, upper);
  else if (lanes.every(([, hi]) => hi === max)) mask = signed ? integer.ge_s(input, lower) : integer.ge_u(input, lower);
  else mask = integer.le_u(integer.sub(input, lower), imm(lanes.map(([lo, hi]) => hi - lo)));

  if (vector && comparisons.some(empty))
    mask = m.v128.and(mask, vectorLiteral(comparisons.map(pair => empty(pair) ? 0n : -1n)));
  if (vector && format.width === 64) mask = m.i64x2.extend_low_i32x4_s(mask);
  if (!invert) return mask;
  return vector ? m.v128.not(mask) : m.i32.eqz(mask);
}
