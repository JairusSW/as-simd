// IEEE binary16 and bfloat16, plus OCP compact interchange encodings.
export enum FloatFormat {
  E2M1,
  E2M3,
  E3M2,
  E4M3FN,
  E5M2,
  F16,
  BF16,
}

@inline function roundRight64(bits: u64, shift: i32): u64 {
  return (bits + ((u64(1) << (shift - 1)) - 1) + ((bits >> shift) & 1)) >> shift;
}

@inline function narrowFloat64(bits: u64, fraction: i32, bias: i32,
  signBit: u16, max: u16, overflow: u16, nan: u16): u16 {
  const sign = (bits >> 63) != 0 ? signBit : 0;
  const magnitude = bits & 0x7fffffffffffffff;
  const exponent = i32(magnitude >> 52) - 1023;
  if (magnitude > 0x7ff0000000000000) return nan;
  if (exponent >= 1 - bias) {
    const rounded = roundRight64(magnitude, 52 - fraction) - (u64(1023 - bias) << fraction);
    return sign | (rounded <= max ? u16(rounded) : overflow);
  }
  // The target subnormal unit is 2^(1-bias-fraction). At half of
  // that unit the source significand needs a 53-bit right shift.
  const shift = 53 - bias - fraction - exponent;
  if (shift > 53) return sign;
  const significand = (magnitude & 0x000fffffffffffff) | 0x0010000000000000;
  return sign | u16(roundRight64(significand, shift));
}

/** Encode binary64 directly with round-to-nearest, ties-to-even. Saturate controls FP8 overflow. */
@inline export function encodeFloat64(value: f64, format: FloatFormat, saturate: bool = true): u16 {
  const bits = reinterpret<u64>(value);
  switch (format) {
    case FloatFormat.E2M1: return narrowFloat64(bits, 1, 1, 0x8, 0x7, 0x7, 0);
    case FloatFormat.E2M3: return narrowFloat64(bits, 3, 1, 0x20, 0x1f, 0x1f, 0);
    case FloatFormat.E3M2: return narrowFloat64(bits, 2, 3, 0x20, 0x1f, 0x1f, 0);
    case FloatFormat.E4M3FN: return narrowFloat64(bits, 3, 7, 0x80, 0x7e, saturate ? 0x7e : 0x7f, 0x7f);
    case FloatFormat.E5M2: return narrowFloat64(bits, 2, 15, 0x80, 0x7b, saturate ? 0x7b : 0x7c, 0x7e);
    case FloatFormat.F16: return narrowFloat64(bits, 10, 15, 0x8000, 0x7bff, 0x7c00, 0x7e00);
    case FloatFormat.BF16: {
      const nan = u16((bits >> 48) & 0x8000) | 0x7fc0 | u16((bits >> 45) & 0x3f);
      return narrowFloat64(bits, 7, 127, 0x8000, 0x7f7f, 0x7f80, nan);
    }
    default: unreachable();
  }
  return 0;
}

/** Convert an IEEE binary16 or bfloat16 code to an OCP FP8 code. */
@inline export function convertFloat16ToFP8(
  code: u16, source: FloatFormat, destination: FloatFormat, saturate: bool = true,
): u8 {
  if (source != FloatFormat.F16 && source != FloatFormat.BF16) unreachable();
  if (destination != FloatFormat.E4M3FN && destination != FloatFormat.E5M2) unreachable();
  if (source == FloatFormat.F16 && destination == FloatFormat.E5M2) {
    // The exponent fields agree, so round off the low eight fraction bits.
    const magnitude = u32(code) & 0x7fff;
    if (magnitude > 0x7c00) return 0x7e;
    const rounded = roundRight(magnitude, 8);
    return u8(min(rounded, saturate ? 0x7b : 0x7c) | ((code >> 8) & 0x80));
  }
  const half = source == FloatFormat.F16;
  const e4m3 = destination == FloatFormat.E4M3FN;
  const magnitude = u32(code) & 0x7fff;
  const infinity: u32 = half ? 0x7c00 : 0x7f80;
  const nan = e4m3 ? 0x7f : 0x7e;
  if (magnitude > infinity) return u8(nan);
  const sourceBias = half ? 15 : 127;
  const destBias = e4m3 ? 7 : 15;
  const destFraction = e4m3 ? 3 : 2;
  const sourceFraction = half ? 10 : 7;
  const minNormal = u32(sourceBias - destBias + 1) << sourceFraction;
  const shift = sourceFraction - destFraction;
  const normal = roundRight(magnitude, shift) - (u32(sourceBias - destBias) << destFraction);
  const bits = half ? (magnitude << 13) + 0x38000000 : magnitude << 16;
  const grid = u32(151 - destBias - destFraction) << 23;
  // Widened half subnormals use a fictitious leading one here. They still
  // round to zero because they are far below the smallest FP8 midpoint.
  const fraction = reinterpret<u32>(reinterpret<f32>(bits) + reinterpret<f32>(grid)) - grid;
  const rounded = select<u32>(fraction, normal, magnitude < minNormal);
  const limit: u32 = e4m3 ? (saturate ? 0x7e : 0x7f) : (saturate ? 0x7b : 0x7c);
  return u8(min(rounded, limit) | ((code >> 8) & 0x80));
}

@inline export function loadFourCodes(ptr: usize, width: i32): u64 {
  if (width == 4) return load<u16>(ptr);
  if (width == 16) return load<u64>(ptr);
  if (width == 8) return load<u32>(ptr);
  return u32(load<u16>(ptr)) | (u32(load<u8>(ptr, 2)) << 16);
}

@inline export function fp4FloatBits(code: u32): u32 {
  // The two lookup constants contain the upper bytes of the binary32 magnitude.
  const shift = (code & 7) << 3;
  const low = u32(0xc0804000c0800000 >> shift) & 255;
  const high = u32(0x404040403f3f3f00 >> shift) & 255;
  return (code & 8) << 28 | high << 24 | low << 16;
}

@inline export function floatBits(format: FloatFormat): i32 {
  switch (format) {
    case FloatFormat.E2M1: return 4;
    case FloatFormat.E2M3:
    case FloatFormat.E3M2: return 6;
    case FloatFormat.E4M3FN:
    case FloatFormat.E5M2: return 8;
    case FloatFormat.F16:
    case FloatFormat.BF16: return 16;
    default: unreachable();
  }
  return 0;
}

@inline function decode(code: u32, expBits: i32, mantBits: i32, bias: i32, specials: i32): f32 {
  const sign = (code & (1 << (expBits + mantBits))) << (31 - expBits - mantBits);
  const expMask = (1 << expBits) - 1;
  const exponent = (code >> mantBits) & expMask;
  const mantissa = code & ((1 << mantBits) - 1);
  if (exponent == 0) {
    const magnitude = f32(mantissa) * reinterpret<f32>(u32(128 - bias - mantBits) << 23);
    return reinterpret<f32>(reinterpret<u32>(magnitude) | sign);
  }
  if (exponent == expMask) {
    if (specials == 2) {
      const fraction = mantissa << (23 - mantBits);
      return reinterpret<f32>(sign | 0x7f800000 | (fraction != 0 ? fraction | 0x00400000 : 0));
    }
    if (specials == 1 && mantissa == 7) return reinterpret<f32>(sign | 0x7fc00000);
  }
  return reinterpret<f32>(sign | ((exponent + u32(127 - bias)) << 23) | (mantissa << (23 - mantBits)));
}

// After shifting the half bits into the binary32 significand and exponent
// fields, this exact scale also widens subnormals. Handle exponent 31 in
// integer bits so no floating arithmetic can change a NaN's payload.
@inline export function widenHalf(code: u16, quiet: bool = true): f32 {
  const magnitude = u32(code) & 0x7fff;
  const sign = (u32(code) & 0x8000) << 16;
  const shifted = magnitude << 13;
  const bits = magnitude < 0x7c00
    ? reinterpret<u32>(reinterpret<f32>(shifted) * reinterpret<f32>(0x77800000))
    : shifted + 0x70000000 | (quiet && magnitude > 0x7c00 ? 0x00400000 : 0);
  return reinterpret<f32>(bits | sign);
}

/** Decode a right-aligned interchange code. Bits above the format width are ignored. */
@inline export function decodeFloat(code: u16, format: FloatFormat): f32 {
  switch (format) {
    case FloatFormat.E2M1: return reinterpret<f32>(fp4FloatBits(code));
    case FloatFormat.E2M3: return decode(code, 2, 3, 1, 0);
    case FloatFormat.E3M2: return decode(code, 3, 2, 3, 0);
    case FloatFormat.E4M3FN: return decode(code, 4, 3, 7, 1);
    case FloatFormat.E5M2: return decode(code, 5, 2, 15, 2);
    case FloatFormat.F16: return widenHalf(code);
    case FloatFormat.BF16: {
      const bits = u32(code) << 16;
      return reinterpret<f32>((bits & 0x7fffffff) > 0x7f800000 ? bits | 0x00400000 : bits);
    }
    default: unreachable();
  }
  return 0;
}

@inline function roundRight(bits: u32, shift: i32): u32 {
  return (bits + ((1 << (shift - 1)) - 1) + ((bits >> shift) & 1)) >> shift;
}

@inline function encode(
  bits: u32, expBits: i32, mantBits: i32, bias: i32, specials: i32, saturate: bool, finite: bool,
): u16 {
  const sign = (bits >> 31) << (expBits + mantBits);
  const magnitude = bits & 0x7fffffff;
  const infinity = u32(((1 << expBits) - 1) << mantBits);
  const lastCode = infinity | ((1 << mantBits) - 1);
  const maxFinite = specials == 2 ? infinity - 1 : specials == 1 ? lastCode - 1 : lastCode;
  const nan = specials == 2 ? infinity | (1 << (mantBits - 1)) : specials == 1 ? lastCode : 0;
  const overflow = saturate || specials == 0 ? maxFinite : specials == 2 ? infinity : nan;
  const shift = 23 - mantBits;
  const parity = (magnitude >> shift) & 1;
  const rebiasAndRound = u32(((1 << (shift - 1)) - 1) - ((127 - bias) << 23));
  const normal = (magnitude + rebiasAndRound + parity) >> shift;
  // One binary32 ulp at the grid bias equals one destination subnormal
  // unit. The rounded sum's low bits count those units, including carry
  // into the first normal code. Other lanes use the integer result above.
  const grid = u32(151 - bias - mantBits) << 23;
  const subnormal = reinterpret<u32>(reinterpret<f32>(magnitude) + reinterpret<f32>(grid)) - grid;
  const rounded = select<u32>(subnormal, normal, magnitude < (u32(128 - bias) << 23));
  const code = sign | min(rounded, overflow);
  return u16(finite ? code : select<u32>(nan, code, magnitude > 0x7f800000));
}

@inline function encodeHalf(bits: u32): u16 {
  const magnitude = bits & 0x7fffffff;
  const sign = (bits >> 16) & 0x8000;
  // A binary32 ulp at 0.5 is exactly one binary16 subnormal unit.
  // Compute the fraction independently from the integer normal path.
  const fraction = u32(u16(reinterpret<u32>(reinterpret<f32>(magnitude) + f32(0.5))));
  const rounded = (magnitude + (0x0fff - 0x38000000) + ((magnitude >> 13) & 1)) >> 13;
  const normal = select<u32>(rounded, 0x7c00, rounded < 0x7c00);
  const code = select<u32>(fraction, normal, magnitude < 0x38800000);
  return select<u16>(0x7e00, u16(sign | code), magnitude > 0x7f800000);
}

@inline function encodeFloatBits(bits: u32, format: FloatFormat, saturate: bool, finite: bool): u16 {
  switch (format) {
    case FloatFormat.E2M1: return encode(bits, 2, 1, 1, 0, true, finite);
    case FloatFormat.E2M3: return encode(bits, 2, 3, 1, 0, true, finite);
    case FloatFormat.E3M2: return encode(bits, 3, 2, 3, 0, true, finite);
    case FloatFormat.E4M3FN: return encode(bits, 4, 3, 7, 1, saturate, finite);
    case FloatFormat.E5M2: return encode(bits, 5, 2, 15, 2, saturate, finite);
    case FloatFormat.F16: return encodeHalf(bits);
    case FloatFormat.BF16:
      if ((bits & 0x7fffffff) > 0x7f800000) return u16((bits >> 16) | 0x40);
      return u16((bits + 0x7fff + ((bits >> 16) & 1)) >> 16);
    default: unreachable();
  }
  return 0;
}

/** Encode with round-to-nearest, ties-to-even. Saturate controls FP8 overflow. */
@inline export function encodeFloat(value: f32, format: FloatFormat, saturate: bool = true): u16 {
  return encodeFloatBits(reinterpret<u32>(value), format, saturate, false);
}

/** Quantize a value that the MX block scan has already proved finite. */
@inline export function encodeFiniteMXFloat(value: f32, format: FloatFormat): u16 {
  return encodeFloatBits(reinterpret<u32>(value), format, true, true);
}
