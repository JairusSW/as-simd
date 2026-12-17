import b from "assemblyscript/binaryen";
import { constantBytes } from "./dot-product.js";
import { preservesLocal } from "./packed-arithmetic.js";
import { integerConstantValue } from "./swar.js";

type LaneWidth = 1 | 2 | 4;
type Extension = { bytes: LaneWidth; high: boolean; signed: boolean; wideningMultiply: number };

const extensions = new Map<number, Extension>([
  [b.ExtendLowSVecI8x16ToVecI16x8, { bytes: 1, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI16x8 }],
  [b.ExtendHighSVecI8x16ToVecI16x8, { bytes: 1, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI16x8 }],
  [b.ExtendLowUVecI8x16ToVecI16x8, { bytes: 1, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI16x8 }],
  [b.ExtendHighUVecI8x16ToVecI16x8, { bytes: 1, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI16x8 }],
  [b.ExtendLowSVecI16x8ToVecI32x4, { bytes: 2, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI32x4 }],
  [b.ExtendHighSVecI16x8ToVecI32x4, { bytes: 2, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI32x4 }],
  [b.ExtendLowUVecI16x8ToVecI32x4, { bytes: 2, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI32x4 }],
  [b.ExtendHighUVecI16x8ToVecI32x4, { bytes: 2, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI32x4 }],
  [b.ExtendLowSVecI32x4ToVecI64x2, { bytes: 4, high: false, signed: true, wideningMultiply: b.ExtMulLowSVecI64x2 }],
  [b.ExtendHighSVecI32x4ToVecI64x2, { bytes: 4, high: true, signed: true, wideningMultiply: b.ExtMulHighSVecI64x2 }],
  [b.ExtendLowUVecI32x4ToVecI64x2, { bytes: 4, high: false, signed: false, wideningMultiply: b.ExtMulLowUVecI64x2 }],
  [b.ExtendHighUVecI32x4ToVecI64x2, { bytes: 4, high: true, signed: false, wideningMultiply: b.ExtMulHighUVecI64x2 }],
]);

const multiplyWidths = new Map([[b.MulVecI16x8, 1], [b.MulVecI32x4, 2], [b.MulVecI64x2, 4]]);
const addWidths = new Map([[b.AddVecI16x8, 1], [b.AddVecI32x4, 2]]);
const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

function adjacentLanes(expr: number, bytes: number, high: boolean, allowTee: boolean) {
  if (b.getExpressionId(expr) !== b.SIMDShuffleId) return;
  const { left, right, mask } = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
  const offset = high ? 8 : 0;
  const start = mask[offset];
  const parity = (start & 15) / bytes;
  if (parity !== 0 && parity !== 1) return;
  for (let i = 0; i < 8; i++) {
    if (mask[offset + i] !== start + i + Math.floor(i / bytes) * bytes) return;
  }
  const [input, discarded] = start < 16 ? [left, right] : [right, left];
  // The unused shuffle operand also evaluates. Only discard an inert read.
  const other = b.getExpressionId(discarded);
  if (other !== b.LocalGetId && other !== b.ConstId) return;
  const source = b.getExpressionInfo(input);
  if (source.id === b.LocalGetId) return { input, index: (source as b.LocalGetInfo).index, parity };
  if (allowTee && source.id === b.LocalSetId && (source as b.LocalSetInfo).isTee)
    return { input, index: (source as b.LocalSetInfo).index, parity };
  return undefined;
}

type LaneSource = NonNullable<ReturnType<typeof adjacentLanes>>;

function signedProduct(m: b.Module, expr: number, allowTee: boolean) {
  const product = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (product.id !== b.BinaryId) return;
  const high = product.op === b.ExtMulHighSVecI32x4;
  const wide = product.op === b.ExtMulLowSVecI32x4 || high;
  if (!wide && product.op !== b.MulVecI32x4) return;
  const operand = (value: number): LaneSource | number[] | undefined => {
    const source = wide ? adjacentLanes(value, 2, high, allowTee) : signedHalfwords(value, allowTee);
    if (source) return source;
    const bytes = constantBytes(m, value);
    if (!bytes || bytes.length !== 16) return;
    if (wide) return bytes.slice(high ? 8 : 0, high ? 16 : 8);
    const weights = [];
    for (let i = 0; i < 16; i += 4) {
      const sign = bytes[i + 1] & 128 ? 255 : 0;
      if (bytes[i + 2] !== sign || bytes[i + 3] !== sign) return;
      weights.push(bytes[i], bytes[i + 1]);
    }
    return weights;
  };
  const a = operand(product.left), c = operand(product.right);
  if (!a || !c) return;
  if (Array.isArray(a)) return Array.isArray(c) ? undefined : { source: c, weights: a };
  if (Array.isArray(c)) return { source: a, weights: c };
  if (a.parity === c.parity) return { source: a, other: c };
  return undefined;
}

function signedHalfwords(expr: number, allowTee: boolean) {
  const node = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (node.id !== b.UnaryId) return;
  const width = extensions.get(node.op);
  if (width?.bytes === 2 && width.signed) return adjacentLanes(node.value, 2, width.high, allowTee);
  return undefined;
}

function readsSource(source: LaneSource, index: number): boolean {
  if (source.index === index) return true;
  // asc can tee a vector into both the original local and a temporary for
  // the unused half of a shuffle. Both names hold the same value.
  let node = b.getExpressionInfo(source.input) as b.LocalSetInfo;
  while (node.id === b.LocalSetId && node.isTee) {
    if (node.index === index) return true;
    node = b.getExpressionInfo(node.value) as b.LocalSetInfo;
  }
  return false;
}

function fuseSignedPairDot(m: b.Module, left: number, right: number): number | undefined {
  const first = signedProduct(m, left, true), second = signedProduct(m, right, false);
  if (!first || !second || first.source.parity === second.source.parity) return;
  const a = first.source, c = first.other;
  if (first.weights && second.weights && readsSource(a, second.source.index)) {
    const [even, odd] = a.parity === 0 ? [first.weights, second.weights] : [second.weights, first.weights];
    const weights = [];
    for (let i = 0; i < 8; i += 2) weights.push(even[i], even[i + 1], odd[i], odd[i + 1]);
    return m.i32x4.dot_i16x8_s(a.input, m.v128.const(weights));
  }
  if (!c || !second.other) return;
  const aligned = readsSource(a, second.source.index) && readsSource(c, second.other.index) &&
    preservesLocal(c.input, second.source.index);
  const crossed = readsSource(a, second.other.index) && readsSource(c, second.source.index) &&
    preservesLocal(c.input, second.other.index);
  if (!aligned && !crossed) return;
  // The first product evaluates both sources in their original order. The
  // second product only rereads those locals, with complementary lane picks.
  // Each 32-bit product fits, and the final addition wraps in both forms.
  return m.i32x4.dot_i16x8_s(a.input, c.input);
}

function narrowedCoefficient(m: b.Module, expr: number, width: Extension): number | undefined {
  const { bytes, signed, high } = width;
  const node = b.getExpressionInfo(expr) as b.UnaryInfo;
  let literal = constantBytes(m, expr);
  if (!literal && bytes === 4 && node.id === b.UnaryId && node.op === b.SplatVecI64x2) {
    const scalar = b.getExpressionInfo(node.value) as b.UnaryInfo;
    if (scalar.id === b.UnaryId && scalar.op === (signed ? b.ExtendSInt32 : b.ExtendUInt32))
      return m.i32x4.splat(scalar.value);
    const bits = integerConstantValue(node.value, 64);
    if (bits !== null)
      literal = Array.from({ length: 16 }, (_, i) => Number((bits >> BigInt((i & 7) * 8)) & 255n));
  }
  if (!literal || literal.length !== 16) return;
  const narrowed = Array<number>(16).fill(0);
  for (let lane = 0; lane < 16 / (bytes * 2); lane++) {
    const offset = lane * bytes * 2;
    const extension = signed && (literal[offset + bytes - 1] & 128) ? 255 : 0;
    for (let i = 0; i < bytes; ++i) {
      if (literal[offset + bytes + i] !== extension) return;
      narrowed[(high ? 8 : 0) + lane * bytes + i] = literal[offset + i];
    }
  }
  return m.v128.const(narrowed);
}

export function fuseWidenedArithmetic(m: b.Module, expr: number, coefficients = false): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (op === b.AddVecI32x4) {
    const dot = fuseSignedPairDot(m, left, right);
    if (dot) return dot;
  }
  const product = multiplyWidths.get(op), sum = addWidths.get(op);
  if (!product && !sum) return expr;
  const a = b.getExpressionInfo(left) as b.UnaryInfo;
  const c = b.getExpressionInfo(right) as b.UnaryInfo;
  const aw = a.id === b.UnaryId ? extensions.get(a.op) : undefined;
  const cw = c.id === b.UnaryId ? extensions.get(c.op) : undefined;
  if (coefficients && product && aw?.bytes === product && !cw) {
    const factor = narrowedCoefficient(m, right, aw);
    if (factor) return raw._BinaryenBinary(m.ptr, aw.wideningMultiply, a.value, factor);
  }
  if (coefficients && product && cw?.bytes === product && !aw) {
    const factor = narrowedCoefficient(m, left, cw);
    if (factor) return raw._BinaryenBinary(m.ptr, cw.wideningMultiply, factor, c.value);
  }
  if (!aw || !cw || aw.bytes !== (product ?? sum) || cw.bytes !== aw.bytes || aw.signed !== cw.signed) return expr;
  const { bytes, signed, high } = aw;
  if (product) {
    if (a.op !== c.op) return expr;
    // The combined instruction evaluates each original input in the same order.
    return raw._BinaryenBinary(m.ptr, aw.wideningMultiply, a.value, c.value);
  }
  const first = adjacentLanes(a.value, bytes, high, true), second = adjacentLanes(c.value, bytes, cw.high, false);
  if (!first || !second || first.index !== second.index || first.parity === second.parity) return expr;
  const input = first.input;
  return bytes === 1
    ? signed ? m.i16x8.extadd_pairwise_i8x16_s(input) : m.i16x8.extadd_pairwise_i8x16_u(input)
    : signed ? m.i32x4.extadd_pairwise_i16x8_s(input) : m.i32x4.extadd_pairwise_i16x8_u(input);
}
