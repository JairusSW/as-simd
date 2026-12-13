import { FloatFormat } from "./formats";

@inline export function quietNaNs(bits: v128): v128 {
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  return v128.or(bits, v128.and(nan, i32x4.splat(0x00400000)));
}

@inline function miniFloats(
  codes: v128, exponentBits: i32, fractionBits: i32, bias: i32, specials: i32,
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
    const special = i32x4.add(significand, i32x4.splat((255 - maxExponent) << 23));
    decoded = v128.bitselect(special, decoded, infinityOrNaN);
  }
  return v128.or(decoded, signs);
}

/** Four packed values, without reading beyond the four-code group. */
@inline export function loadFourFloats(src: usize, format: FloatFormat): v128 {
  if (format == FloatFormat.F16 || format == FloatFormat.BF16) {
    const codes = i32x4.extend_low_i16x8_u(v128.load64_zero(src));
    // The consuming FP32 arithmetic quiets NaNs from these widened BF16 bits.
    return format == FloatFormat.BF16 ? i32x4.shl(codes, 16) : miniFloats(codes, 5, 10, 15, 2);
  }
  if (format == FloatFormat.E4M3FN || format == FloatFormat.E5M2) {
    const codes = i32x4.extend_low_i16x8_u(i16x8.extend_low_i8x16_u(v128.load32_zero(src)));
    return format == FloatFormat.E4M3FN ? miniFloats(codes, 4, 3, 7, 1) : miniFloats(codes, 5, 2, 15, 2);
  }
  const packed = u32(load<u16>(src)) | (u32(load<u8>(src, 2)) << 16);
  const codes = i32x4(packed, packed >> 6, packed >> 12, packed >> 18);
  return format == FloatFormat.E2M3 ? miniFloats(codes, 2, 3, 1, 0) : miniFloats(codes, 3, 2, 3, 0);
}
