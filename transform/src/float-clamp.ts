import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { stripAffineFloatClamp, type FloatLiteralOperation } from "./float-affine-clamp.js";

const lane = new DataView(new ArrayBuffer(4));

function floatSplatBits(m: b.Module, expr: number): number | undefined {
  const bits = integerSplat(m, expr, 32);
  if (bits !== undefined) return bits;
  const splat = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (splat.id !== b.UnaryId || splat.op !== b.SplatVecF32x4) return;
  const value = b.getExpressionInfo(splat.value) as b.ConstInfo;
  if (value.id !== b.ConstId || value.type !== b.f32) return;
  lane.setFloat32(0, value.value as number, true);
  return lane.getUint32(0, true);
}

function withBound(m: b.Module, value: b.BinaryInfo, valid: (bits: number) => boolean) {
  const right = floatSplatBits(m, value.right);
  if (right !== undefined && valid(right)) return { input: value.left, bound: value.right };
  const left = floatSplatBits(m, value.left);
  return left !== undefined && valid(left) ? { input: value.right, bound: value.left } : undefined;
}

function floatBound(m: b.Module, expr: number, strict: number, pseudo: number, bits: number):
  { input: number; replacesNaN: boolean } | undefined {
  const node = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (node.id !== b.BinaryId || (node.op !== strict && node.op !== pseudo)) return;
  const operands = withBound(m, node, value => value === bits);
  return operands && { input: operands.input, replacesNaN: node.op === pseudo && operands.bound === node.left };
}

const rounding = new Map([
  [b.NearestVecF32x4, "nearest"], [b.FloorVecF32x4, "floor"],
  [b.CeilVecF32x4, "ceil"], [b.TruncVecF32x4, "trunc"],
] as const);

export type FloatPackSchedule = { kind: "bits" | "relaxed"; nearestBytesOnly?: true };
export type SignedFloatPackSchedule = { kind: "bits" | "int-clamp" | "relaxed"; bytesOnly?: true };

const raw = b as unknown as {
  _BinaryenUnary(module: number, op: number, expr: number): number;
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

type FloatNarrowRange = { upperBits: number; lowerBits: number };
const unsigned8 = { upperBits: 0x437f0000, lowerBits: 0 }; // [0, 255]
const unsigned16 = { upperBits: 0x477fff00, lowerBits: 0 }; // [0, 65535]
const signed8 = { upperBits: 0x42fe0000, lowerBits: 0xc3000000 }; // [-128, 127]
const signed16 = { upperBits: 0x46fffe00, lowerBits: 0xc7000000 }; // [-32768, 32767]

const affineOps = new Map([
  [b.MinVecF32x4, "min"], [b.MaxVecF32x4, "max"], [b.MulVecF32x4, "mul"],
  [b.AddVecF32x4, "add"], [b.SubVecF32x4, "sub"],
] as const);

function floatFromBits(bits: number): number {
  lane.setUint32(0, bits, true);
  return lane.getFloat32(0, true);
}

function literalOperation(m: b.Module, expr: number): FloatLiteralOperation<number> | undefined {
  const node = b.getExpressionInfo(expr) as b.BinaryInfo;
  const op = node.id === b.BinaryId ? affineOps.get(node.op) : undefined;
  if (!op) return;
  const operands = withBound(m, node, bits => Number.isFinite(floatFromBits(bits)));
  if (!operands) return;
  const literal = floatFromBits(floatSplatBits(m, operands.bound)!);
  const literalFirst = operands.bound === node.left;
  return { op, literal, literalFirst, input: operands.input,
    replaceInput: input => literalFirst ? m.f32x4[op](operands.bound, input) : m.f32x4[op](input, operands.bound) };
}

function clampedConversion(m: b.Module, expr: number, { upperBits, lowerBits }: FloatNarrowRange, unsignedHalf = false): number {
  const conversion = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (conversion.id !== b.UnaryId) return expr;
  const signed = lowerBits !== 0;
  if (conversion.op !== b.TruncSatSVecF32x4ToVecI32x4 &&
      (signed || conversion.op !== b.TruncSatUVecF32x4ToVecI32x4)) return expr;
  const round = b.getExpressionInfo(conversion.value) as b.UnaryInfo;
  const op = round.id === b.UnaryId ? rounding.get(round.op) : undefined;
  const input = op === undefined ? conversion.value : round.value;
  if (process.env["AS_SIMD_FLOAT_AFFINE_CLAMP"] !== "0") {
    const conversionLimit = unsignedHalf ? 32767 : conversion.op === b.TruncSatUVecF32x4ToVecI32x4 ? 2147483647 : Infinity;
    const affine = stripAffineFloatClamp(input, floatFromBits(lowerBits), floatFromBits(upperBits),
      conversionLimit, value => literalOperation(m, value));
    if (affine !== undefined) {
      const rounded = op === undefined || op === "trunc" ? affine : m.f32x4[op](affine);
      return m.i32x4.trunc_sat_f32x4_s(rounded);
    }
  }
  const lower = (value: number) => floatBound(m, value, b.MaxVecF32x4, b.PMaxVecF32x4, lowerBits);
  const outerLower = lower(input);
  const belowMax = outerLower && (!signed || !outerLower.replacesNaN) ? outerLower.input : input;
  const upper = floatBound(m, belowMax, b.MinVecF32x4, b.PMinVecF32x4, upperBits);
  const innerLower = upper && lower(upper.input);
  // Pseudo min/max choose the first operand on NaN. A lower bound of
  // zero agrees with conversion, but a nonzero bound needs to survive
  // unless the other endpoint already replaced the NaN.
  const omitUpper = upper && (!upper.replacesNaN || innerLower?.replacesNaN);
  if (!signed && !omitUpper) return expr;
  const value = omitUpper
    ? innerLower && (!signed || !innerLower.replacesNaN) ? innerLower.input : upper.input
    : belowMax;
  if (value === input) return expr;
  const rounded = op === undefined || op === "trunc" ? value : m.f32x4[op](value);
  // Unsigned integer narrow takes signed inputs. Signed conversion keeps
  // large positive floats positive all the way into the final saturation.
  return m.i32x4.trunc_sat_f32x4_s(rounded);
}

function packByteHalf(m: b.Module, expr: number, signed: boolean): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.id !== b.BinaryId ||
      narrow.op !== b.NarrowSVecI32x4ToVecI16x8 && (signed || narrow.op !== b.NarrowUVecI32x4ToVecI16x8)) return expr;
  const range = signed ? signed8 : unsigned8;
  const unsignedHalf = narrow.op === b.NarrowUVecI32x4ToVecI16x8;
  const left = clampedConversion(m, narrow.left, range, unsignedHalf);
  const right = clampedConversion(m, narrow.right, range, unsignedHalf);
  // The byte narrow interprets 16-bit inputs as signed. Keep the signed
  // intermediate when removing the float ceiling. For an originally
  // unsigned intermediate, both inputs must be proven to fit.
  if (narrow.op === b.NarrowUVecI32x4ToVecI16x8 && (left === narrow.left || right === narrow.right) ||
      left === narrow.left && right === narrow.right) return expr;
  return m.i16x8.narrow_i32x4_s(left, right);
}

function boundedUnsignedCode(m: b.Module, expr: number, width: 8 | 16,
  unsignedHalf: boolean, schedule: FloatPackSchedule): number {
  const n = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (n.id !== b.UnaryId ||
      (n.op !== b.TruncSatSVecF32x4ToVecI32x4 && n.op !== b.TruncSatUVecF32x4ToVecI32x4)) return 0;
  const reduced = clampedConversion(m, expr, width === 8 ? unsigned8 : unsigned16, unsignedHalf);
  // An unsigned conversion can yield a bit pattern the integer narrow
  // reads as negative. An unsigned intermediate halfword has the same
  // problem at the byte pack. Reuse the existing clamp proof in both cases.
  if (reduced === expr && (unsignedHalf || n.op !== b.TruncSatSVecF32x4ToVecI32x4)) return 0;
  const value = (b.getExpressionInfo(reduced) as b.UnaryInfo).value;
  const n1 = b.getExpressionInfo(value) as b.UnaryInfo;
  const round = n1.id === b.UnaryId ? rounding.get(n1.op) : undefined;
  if (schedule.nearestBytesOnly && round !== "nearest") return 0;
  const input = round ? n1.value : value;
  const f = (x: number) => m.f32x4.splat(m.f32.const(x));
  // Keeping zero as the first operand also maps every NaN to zero.
  const bounded = m.f32x4.pmin(m.f32x4.pmax(f(0), input), f(width === 8 ? 255 : 65535));
  if (schedule.kind === "relaxed") {
    const rounded = round === undefined || round === "trunc" ? bounded : m.f32x4[round](bounded);
    return raw._BinaryenUnary(m.ptr, b.RelaxedTruncSVecF32x4ToVecI32x4, rounded);
  }
  // Adding 2^23 rounds a nonnegative FP32 value to the nearest even
  // integer and leaves that integer in the low fraction bits. The
  // bounded inputs cannot carry into the exponent.
  const integral = round === "nearest" ? bounded : round === "ceil" ? m.f32x4.ceil(bounded) : m.f32x4.floor(bounded);
  return m.f32x4.add(f(2 ** 23), integral);
}

function fuseUnsignedFloatPack(m: b.Module, narrow: b.BinaryInfo, schedule: FloatPackSchedule): number {
  const relaxed = schedule.kind === "relaxed";
  if (relaxed && !(m.getFeatures() & b.Features.RelaxedSIMD)) return 0;
  if (narrow.op === b.NarrowUVecI32x4ToVecI16x8) {
    if (schedule.nearestBytesOnly) return 0;
    const a = boundedUnsignedCode(m, narrow.left, 16, false, schedule);
    const c = boundedUnsignedCode(m, narrow.right, 16, false, schedule);
    if (!a || !c) return 0;
    return relaxed ? m.i16x8.narrow_i32x4_u(a, c) :
      m.i8x16.shuffle(a, c, [0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24, 25, 28, 29]);
  }
  if (narrow.op !== b.NarrowUVecI16x8ToVecI8x16) return 0;
  const half = (expr: number) => {
    const n = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (n.id !== b.BinaryId || (n.op !== b.NarrowUVecI32x4ToVecI16x8 && n.op !== b.NarrowSVecI32x4ToVecI16x8)) return 0;
    const unsigned = n.op === b.NarrowUVecI32x4ToVecI16x8;
    const a = boundedUnsignedCode(m, n.left, 8, unsigned, schedule);
    const c = boundedUnsignedCode(m, n.right, 8, unsigned, schedule);
    if (!a || !c) return 0;
    return relaxed ? m.i16x8.narrow_i32x4_s(a, c) :
      m.i8x16.shuffle(a, c, [0, 4, 8, 12, 16, 20, 24, 28, 0, 4, 8, 12, 16, 20, 24, 28]);
  };
  const left = half(narrow.left), right = left && half(narrow.right);
  if (!right) return 0;
  return relaxed ? m.i8x16.narrow_i16x8_u(left, right) :
    m.i8x16.shuffle(left, right, [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]);
}

function signedNearest(m: b.Module, expr: number, range: FloatNarrowRange): number | undefined {
  const conversion = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (conversion.id !== b.UnaryId || conversion.op !== b.TruncSatSVecF32x4ToVecI32x4) return;
  const unclamped = clampedConversion(m, expr, range);
  const rounding = b.getExpressionInfo((b.getExpressionInfo(unclamped) as b.UnaryInfo).value) as b.UnaryInfo;
  return rounding.id === b.UnaryId && rounding.op === b.NearestVecF32x4 ? rounding.value : undefined;
}

/** Round signed lanes within a single binary32 binade and gather their low bits. */
export function fuseSignedFloatPack(m: b.Module, func: number, expr: number, schedule: SignedFloatPackSchedule): number {
  const { kind, bytesOnly } = schedule;
  if (!func || kind === "relaxed" && !(m.getFeatures() & b.Features.RelaxedSIMD)) return expr;
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (narrow.op !== b.NarrowSVecI16x8ToVecI8x16 && narrow.op !== b.NarrowSVecI32x4ToVecI16x8) return expr;
  const bytes = narrow.op === b.NarrowSVecI16x8ToVecI8x16;
  if (bytesOnly && !bytes) return expr;
  const range = bytes ? signed8 : signed16;
  const halves = [narrow.left, narrow.right].map(ref => b.getExpressionInfo(ref) as b.BinaryInfo);
  if (bytes && halves.some(half => half.id !== b.BinaryId || half.op !== b.NarrowSVecI32x4ToVecI16x8)) return expr;
  const inputs = (bytes ? halves.flatMap(half => [half.left, half.right]) : [narrow.left, narrow.right])
    .map(value => signedNearest(m, value, range));
  if (inputs.some(value => value === undefined)) return expr;
  const f = (value: number) => m.f32x4.splat(m.f32.const(value));
  const bias = 1.5 * 2 ** 23;
  const lower = floatFromBits(range.lowerBits), upper = floatFromBits(range.upperBits);
  const emit = (value: number) => {
    const slot = raw._BinaryenFunctionAddVar(func, b.v128);
    const get = () => m.local.get(slot, b.v128);
    if (kind === "int-clamp") {
      const code = m.local.tee(slot, m.f32x4.add(f(bias), value), b.v128);
      const bound = (rail: number) => m.i32x4.splat(m.i32.const(0x4b400000 + rail));
      // The encoded rails are positive. Positive FP32 values have the
      // same order as their signed integer bits, and all negative
      // encodings compare below the lower rail. Mask NaNs after clipping.
      const clipped = m.i32x4.min_s(m.i32x4.max_s(code, bound(lower)), bound(upper));
      return m.v128.and(clipped, m.f32x4.eq(get(), get()));
    }
    // Pseudo extrema retain a NaN in their first operand. Clean it after
    // clipping. The tee also keeps every source load in evaluation order.
    const clipped = m.f32x4.pmin(m.f32x4.pmax(value, f(lower)), f(upper));
    const clean = m.v128.and(m.local.tee(slot, clipped, b.v128), m.f32x4.eq(get(), get()));
    if (kind === "relaxed")
      return raw._BinaryenUnary(m.ptr, b.RelaxedTruncSVecF32x4ToVecI32x4, m.f32x4.nearest(clean));
    // Both rails lie in the interior of the unit-spaced binade after
    // adding 1.5 * 2^23. The bias has even parity and zero low bits.
    return m.f32x4.add(f(bias), clean);
  };
  const [a, c, d, e] = inputs.map(value => emit(value!));
  const half = (x: number, y: number) => kind === "relaxed" ? m.i16x8.narrow_i32x4_s(x, y) :
    bytes ? m.i8x16.shuffle(x, y, [0, 4, 8, 12, 16, 20, 24, 28, 0, 4, 8, 12, 16, 20, 24, 28]) :
      m.i8x16.shuffle(x, y, [0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24, 25, 28, 29]);
  if (!bytes) return half(a, c);
  const low = half(a, c), high = half(d, e);
  return kind === "relaxed" ? m.i8x16.narrow_i16x8_s(low, high) :
    m.i8x16.shuffle(low, high, [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]);
}

/** Let integer narrowing clamp float conversions at their final width. */
export function fuseFloatNarrow(m: b.Module, expr: number, schedule?: FloatPackSchedule): number {
  const narrow = b.getExpressionInfo(expr) as b.BinaryInfo;
  const packed = schedule && fuseUnsignedFloatPack(m, narrow, schedule);
  if (packed) return packed;
  if (narrow.op === b.NarrowUVecI16x8ToVecI8x16 || narrow.op === b.NarrowSVecI16x8ToVecI8x16) {
    const signed = narrow.op === b.NarrowSVecI16x8ToVecI8x16;
    const left = packByteHalf(m, narrow.left, signed);
    const right = packByteHalf(m, narrow.right, signed);
    if (left === narrow.left && right === narrow.right) return expr;
    return signed ? m.i8x16.narrow_i16x8_s(left, right) : m.i8x16.narrow_i16x8_u(left, right);
  }
  if (narrow.op === b.NarrowUVecI32x4ToVecI16x8 || narrow.op === b.NarrowSVecI32x4ToVecI16x8) {
    const signed = narrow.op === b.NarrowSVecI32x4ToVecI16x8;
    const range = signed ? signed16 : unsigned16;
    const left = clampedConversion(m, narrow.left, range);
    const right = clampedConversion(m, narrow.right, range);
    if (left === narrow.left && right === narrow.right) return expr;
    return signed ? m.i16x8.narrow_i32x4_s(left, right) : m.i16x8.narrow_i32x4_u(left, right);
  }
  return expr;
}

/** Select cheaper min/max instructions for a constant clamp to a nonnegative range. */
export function lowerFloatClamp(m: b.Module, expr: number): number {
  const min = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (min.id !== b.BinaryId || min.op !== b.MinVecF32x4) return expr;
  const upper = withBound(m, min, bits => bits > 0 && bits <= 0x7f800000);
  if (!upper) return expr;
  const max = b.getExpressionInfo(upper.input) as b.BinaryInfo;
  if (max.id !== b.BinaryId || max.op !== b.MaxVecF32x4) return expr;
  const lower = withBound(m, max, bits => bits === 0);
  if (!lower) return expr;

  // With the value first, both pseudo operations keep a NaN. Adding +0
  // quiets signaling NaNs and converts -0 to +0, as strict max with +0 does.
  const result = m.f32x4.pmin(m.f32x4.pmax(lower.input, lower.bound), upper.bound);
  const input = b.getExpressionInfo(lower.input) as b.BinaryInfo;
  if (input.id === b.BinaryId && input.op === b.AddVecF32x4 &&
      withBound(m, input, bits => (bits & 0x7fffffff) > 0 && (bits & 0x7fffffff) < 0x7f800000)) {
    // Addition quiets NaNs and cannot produce -0 with a nonzero constant.
    return result;
  }
  return m.f32x4.add(result, m.v128.const(new Array(16).fill(0)));
}
