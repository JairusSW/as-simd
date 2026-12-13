import { FloatFormat } from "./formats";

@inline export function quietNaNs(bits: v128): v128 {
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  return v128.or(bits, v128.and(nan, i32x4.splat(0x00400000)));
}

@inline function miniFloats(
  codes: v128, exponentBits: i32, fractionBits: i32, bias: i32, specials: i32, quiet: bool,
): v128 {
  const signShift = exponentBits + fractionBits;
  const magnitudeMask = (1 << signShift) - 1;
  const magnitude = v128.and(codes, i32x4.splat(magnitudeMask));
  const signs = i32x4.shl(v128.and(codes, i32x4.splat(1 << signShift)), 31 - signShift);
  const significand = i32x4.shl(magnitude, 23 - fractionBits);
  const normal = i32x4.add(significand, i32x4.splat((127 - bias) << 23));
  const subnormal = i32x4.lt_u(magnitude, i32x4.splat(1 << fractionBits));
  // In these lanes the entire magnitude is the fraction. Both the
  // conversion and scale are exact, with normal binary32 intermediates.
  const scale = reinterpret<f32>(u32(128 - bias - fractionBits) << 23);
  const denormal = f32x4.mul(f32x4.convert_i32x4_u(magnitude), f32x4.splat(scale));
  let decoded = v128.bitselect(denormal, normal, subnormal);
  if (specials == 1) {
    const nan = i32x4.eq(magnitude, i32x4.splat(magnitudeMask));
    decoded = v128.bitselect(i32x4.splat(0x7fc00000), decoded, nan);
  } else if (specials == 2) {
    const maxExponent = (1 << exponentBits) - 1;
    const infinity = maxExponent << fractionBits;
    const infinityOrNaN = i32x4.ge_u(magnitude, i32x4.splat(infinity));
    let special = i32x4.add(significand, i32x4.splat((255 - maxExponent) << 23));
    if (quiet) special = quietNaNs(special);
    decoded = v128.bitselect(special, decoded, infinityOrNaN);
  }
  return v128.or(decoded, signs);
}

// E5M2 has the same exponent field as binary16, with eight fewer
// fraction bits. Both can widen by multiplying the shifted magnitude
// by an exact power of two, with separate handling for exponent 31.
@inline function widenHalfVector(codes: v128, quiet: bool, missingBits: i32 = 0): v128 {
  const magnitude = v128.and(codes, i32x4.splat(0x7fff >> missingBits));
  const sign = i32x4.shl(v128.and(codes, i32x4.splat(0x8000 >> missingBits)), 16 + missingBits);
  const shifted = i32x4.shl(magnitude, 13 + missingBits);
  const finite = f32x4.mul(shifted, i32x4.splat(0x77800000));
  const limit = i32x4.splat(0x7c00 >> missingBits);
  let special = i32x4.add(shifted, i32x4.splat(0x70000000));
  if (quiet) {
    const nan = i32x4.gt_u(magnitude, limit);
    special = v128.or(special, v128.and(nan, i32x4.splat(0x00400000)));
  }
  return v128.or(v128.bitselect(special, finite, i32x4.ge_u(magnitude, limit)), sign);
}

@inline export function loadFourFP4(src: usize): v128 {
  const packed = u32(load<u16>(src));
  return miniFloats(i32x4(packed, packed >> 4, packed >> 8, packed >> 12), 2, 1, 1, 0, false);
}

/** Four packed values, without reading beyond the four-code group. */
@inline export function loadFourFloats(src: usize, format: FloatFormat, quiet: bool = false): v128 {
  if (format == FloatFormat.F16 || format == FloatFormat.BF16) {
    const codes = i32x4.extend_low_i16x8_u(v128.load64_zero(src));
    // The consuming FP32 arithmetic quiets NaNs from these widened BF16 bits.
    if (format == FloatFormat.BF16) {
      const bits = i32x4.shl(codes, 16);
      return quiet ? quietNaNs(bits) : bits;
    }
    return widenHalfVector(codes, quiet);
  }
  if (format == FloatFormat.E4M3FN || format == FloatFormat.E5M2) {
    const codes = i32x4.extend_low_i16x8_u(i16x8.extend_low_i8x16_u(v128.load32_zero(src)));
    return format == FloatFormat.E4M3FN ? miniFloats(codes, 4, 3, 7, 1, quiet) : widenHalfVector(codes, quiet, 8);
  }
  const packed = u32(load<u16>(src)) | (u32(load<u8>(src, 2)) << 16);
  const codes = i32x4(packed, packed >> 6, packed >> 12, packed >> 18);
  return format == FloatFormat.E2M3 ? miniFloats(codes, 2, 3, 1, 0, quiet) : miniFloats(codes, 3, 2, 3, 0, quiet);
}

@inline function encodeMiniFloats(
  values: v128, exponentBits: i32, fractionBits: i32, bias: i32, specials: i32, saturate: bool,
): v128 {
  const shift = 23 - fractionBits;
  const signPosition = exponentBits + fractionBits;
  const magnitude = v128.and(values, i32x4.splat(0x7fffffff));
  const signs = i32x4.shl(i32x4.shr_u(values, 31), signPosition);
  const roundedBias = i32x4.add(i32x4.splat((1 << (shift - 1)) - 1),
    v128.and(i32x4.shr_u(magnitude, shift), i32x4.splat(1)));
  const normal = i32x4.add(i32x4.shr_u(i32x4.add(magnitude, roundedBias), shift),
    i32x4.splat((bias - 127) << fractionBits));

  // Scale compact subnormals into integer units before rounding. Power
  // of two scaling is exact throughout the range where these lanes matter.
  const minNormal = i32x4.splat((128 - bias) << 23);
  const subnormal = i32x4.lt_u(magnitude, minNormal);
  const scale = reinterpret<f32>(u32(126 + bias + fractionBits) << 23);
  const fraction = i32x4.trunc_sat_f32x4_u(f32x4.nearest(f32x4.mul(magnitude, f32x4.splat(scale))));
  const result = v128.bitselect(fraction, normal, subnormal);

  const lastCode = (1 << signPosition) - 1;
  const infinity = lastCode ^ ((1 << fractionBits) - 1);
  const maxFinite = specials == 2 ? infinity - 1 : specials == 1 ? lastCode - 1 : lastCode;
  const nanCode = specials == 2 ? infinity | (1 << (fractionBits - 1)) : specials == 1 ? lastCode : 0;
  const overflow = saturate || specials == 0 ? maxFinite : specials == 2 ? infinity : nanCode;
  const outside = i32x4.gt_u(result, i32x4.splat(maxFinite));
  const clamped = v128.bitselect(i32x4.splat(overflow), result, outside);
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  return v128.bitselect(i32x4.splat(nanCode), v128.or(clamped, signs), nan);
}

@inline function encodeHalfVector(values: v128): v128 {
  const magnitude = v128.and(values, i32x4.splat(0x7fffffff));
  const sign = v128.and(i32x4.shr_u(values, 16), i32x4.splat(0x8000));
  const parity = v128.and(i32x4.shr_u(magnitude, 13), i32x4.splat(1));
  const bias = i32x4.add(i32x4.splat(0x0fff - 0x38000000), parity);
  const normal = i32x4.shr_u(i32x4.add(magnitude, bias), 13);
  const bounded = i32x4.min_u(normal, i32x4.splat(0x7c00));

  // Adding 0.5 rounds to the binary16 subnormal grid in one operation.
  const fraction = i32x4.sub(f32x4.add(magnitude, f32x4.splat(0.5)), i32x4.splat(0x3f000000));
  const tiny = i32x4.lt_u(magnitude, i32x4.splat(0x38800000));
  const code = v128.or(v128.bitselect(fraction, bounded, tiny), sign);
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  return v128.bitselect(i32x4.splat(0x7e00), code, nan);
}

/** Encode four FP32 lanes as right-aligned compact codes. */
@inline export function encodeFourFloats(values: v128, format: FloatFormat, saturate: bool): v128 {
  switch (format) {
    case FloatFormat.E2M1: return encodeMiniFloats(values, 2, 1, 1, 0, true);
    case FloatFormat.E2M3: return encodeMiniFloats(values, 2, 3, 1, 0, true);
    case FloatFormat.E3M2: return encodeMiniFloats(values, 3, 2, 3, 0, true);
    case FloatFormat.E4M3FN: return encodeMiniFloats(values, 4, 3, 7, 1, saturate);
    case FloatFormat.E5M2: return encodeMiniFloats(values, 5, 2, 15, 2, saturate);
    default: return encodeHalfVector(values);
  }
}
