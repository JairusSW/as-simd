import { FloatFormat } from "./formats";

/** Pack eight six-bit codes into the low 24 bits of each 64-bit lane. */
@inline export function packSixBitPairs(codes: v128): v128 {
  let pairs: v128;
  if (isDefined(AS_SIMD_FP6_PACK_MULTIPLY) && AS_SIMD_FP6_PACK_MULTIPLY != 0) {
    // A 32-bit lane holds x + (y << 16). Shift x by 20 and y by 26
    // with one multiply, then keep the top 12 bits.
    pairs = i32x4.shr_u(i32x4.mul(codes, i32x4.splat((1 << 20) | (1 << 10))), 20);
  } else {
    pairs = i32x4.dot_i16x8_s(codes, i32x4.splat(1 | (64 << 16)));
  }
  return v128.or(pairs, i64x2.shr_u(pairs, 20));
}

/** Compact eight right-aligned six-bit codes held in separate bytes. */
@inline function packEightFP6(codes: u64): u64 {
  const pairs = (codes & 0x003f003f003f003f) | ((codes >> 2) & 0x0fc00fc00fc00fc0);
  const quads = (pairs & 0x00000fff00000fff) | ((pairs >> 4) & 0x00fff00000fff000);
  return (quads & 0xffffff) | ((quads & 0xffffffff00000000) >> 8);
}

/** Store sixteen compact codes in exactly 8, 12, or 16 bytes. */
@inline export function storeCompactSixteen(dst: usize, a: v128, b: v128, c: v128, d: v128, width: i32): void {
  if (width == 6 && (!isDefined(AS_SIMD_FP6_PACK_WORDS) || AS_SIMD_FP6_PACK_WORDS != 0)) {
    const first = i8x16.shuffle(a, b, 0, 4, 8, 12, 16, 20, 24, 28, 0, 0, 0, 0, 0, 0, 0, 0);
    const second = i8x16.shuffle(c, d, 0, 4, 8, 12, 16, 20, 24, 28, 0, 0, 0, 0, 0, 0, 0, 0);
    const left = packEightFP6(u64(i64x2.extract_lane(first, 0)));
    const right = packEightFP6(u64(i64x2.extract_lane(second, 0)));
    store<u64>(dst, left | (right << 48));
    store<u32>(dst, u32(right >> 16), 8);
  } else if (width == 6) {
    const left = packSixBitPairs(i16x8.narrow_i32x4_u(a, b));
    const right = packSixBitPairs(i16x8.narrow_i32x4_u(c, d));
    const packed = i8x16.shuffle(left, right, 0, 1, 2, 8, 9, 10, 16, 17, 18, 24, 25, 26, 0, 0, 0, 0);
    v128.store64_lane(dst, packed, 0);
    v128.store32_lane(dst, packed, 2, 8);
  } else {
    const codes = i8x16.narrow_i16x8_u(i16x8.narrow_i32x4_u(a, b), i16x8.narrow_i32x4_u(c, d));
    if (width == 8) {
      v128.store(dst, codes);
    } else {
      const even = v128.and(codes, i16x8.splat(0x000f));
      const odd = v128.and(i16x8.shr_u(codes, 4), i16x8.splat(0x00f0));
      const pairs = v128.or(even, odd);
      const packed = i8x16.shuffle(pairs, pairs, 0, 2, 4, 6, 8, 10, 12, 14, 0, 0, 0, 0, 0, 0, 0, 0);
      v128.store64_lane(dst, packed, 0);
    }
  }
}

/** Identify NaNs without changing the original payload bits. */
@inline export function floatNaNMask(bits: v128, magnitude: v128): v128 {
  if (isDefined(AS_SIMD_FLOAT_NAN_MASK) && AS_SIMD_FLOAT_NAN_MASK == 2)
    return f32x4.ne(bits, bits);
  if (isDefined(AS_SIMD_FLOAT_NAN_MASK) && AS_SIMD_FLOAT_NAN_MASK == 1)
    return i32x4.gt_s(magnitude, i32x4.splat(0x7f800000));
  return i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
}

@inline export function quietNaNs(bits: v128): v128 {
  const nan = floatNaNMask(bits, v128.and(bits, i32x4.splat(0x7fffffff)));
  return v128.or(bits, v128.and(nan, i32x4.splat(0x00400000)));
}

@inline function miniFloats(codes: v128, signShift: i32, fractionBits: i32, bias: i32, e4m3: bool): v128 {
  const magnitude = v128.and(codes, i32x4.splat((1 << signShift) - 1));
  const signs = i32x4.shl(v128.and(codes, i32x4.splat(1 << signShift)), 31 - signShift);
  // Placing the raw magnitude in the FP32 exponent and fraction slots
  // leaves just the exponent bias to apply. The exact scale also widens
  // a compact subnormal, whose shifted bits represent an FP32 subnormal.
  const shifted = i32x4.shl(magnitude, 23 - fractionBits);
  const finite = f32x4.mul(shifted, i32x4.splat((254 - bias) << 23));
  const decoded = e4m3
    ? v128.bitselect(i32x4.splat(0x7fc00000), finite, i32x4.eq(magnitude, i32x4.splat(127)))
    : finite;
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
  return widenCompactCodes(i32x4(packed, packed >> 4, packed >> 8, packed >> 12), FloatFormat.E2M1);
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
    return widenCompactCodes(codes, format, quiet);
  }
  const packed = u32(load<u16>(src)) | (u32(load<u8>(src, 2)) << 16);
  const codes = i32x4(packed, packed >> 6, packed >> 12, packed >> 18);
  return widenCompactCodes(codes, format, quiet);
}

/** Read eight right-aligned FP4, FP6, or FP8 codes into halfword lanes. */
@inline export function loadEightCompactCodes(src: usize, width: i32): v128 {
  if (width == 4) {
    const bytes = v128.load32_zero(src);
    const low = v128.and(bytes, i8x16.splat(15));
    const high = i8x16.shr_u(bytes, 4);
    return i16x8.extend_low_i8x16_u(i8x16.shuffle(low, high, 0, 16, 1, 17, 2, 18, 3, 19,
      0, 0, 0, 0, 0, 0, 0, 0));
  }
  if (width == 8) return i16x8.extend_low_i8x16_u(v128.load64_zero(src));
  const bytes = v128.load16_lane(src, v128.load32_zero(src), 2, 4);
  // Duplicate overlapping byte pairs. A per-lane multiply chooses how many
  // high bits to discard before the common shift extracts each six-bit code.
  const pairs = i8x16.shuffle(bytes, bytes, 0, 1, 0, 1, 1, 2, 2, 3, 3, 4, 3, 4, 4, 5, 5, 6);
  const offsets = i16x8(1024, 16, 64, 256, 1024, 16, 64, 256);
  return i16x8.shr_u(i16x8.mul(pairs, offsets), 10);
}

// Compact values have at most three fraction bits, so their shifted
// FP32 exponent and fraction fit entirely in the upper halfword.
@inline export function prepareCompactCodes(codes: v128, format: FloatFormat, quiet: bool): v128 {
  const fraction = format == FloatFormat.E2M1 ? 1 :
    format == FloatFormat.E3M2 || format == FloatFormat.E5M2 ? 2 : 3;
  const signBit = format == FloatFormat.E2M1 ? 3 :
    format == FloatFormat.E2M3 || format == FloatFormat.E3M2 ? 5 : 7;
  const magnitudeMask: i32 = (1 << signBit) - 1;
  const magnitude = v128.and(codes, i16x8.splat(<i16>magnitudeMask));
  const sign = v128.and(i16x8.shl(codes, 15 - signBit), i16x8.splat(<i16>0x8000));
  const shifted = i16x8.shl(magnitude, 7 - fraction);
  let bits = shifted;
  if (format == FloatFormat.E4M3FN) {
    // E4M3 reserves just the top magnitude for NaN.
    bits = v128.bitselect(i16x8.splat(0x7fc0), shifted, i16x8.eq(magnitude, i16x8.splat(127)));
  } else if (format == FloatFormat.E5M2) {
    const limit = i16x8.splat(124);
    let special = i16x8.add(shifted, i16x8.splat(0x7000));
    if (quiet) special = v128.or(special, v128.and(i16x8.gt_u(magnitude, limit), i16x8.splat(0x40)));
    bits = v128.bitselect(special, shifted, i16x8.ge_u(magnitude, limit));
  }
  return v128.or(bits, sign);
}

@inline export function widenPreparedCompact(bits: v128, high: bool, format: FloatFormat, preserveNaNBits: bool): v128 {
  const bias = format == FloatFormat.E3M2 ? 3 : format == FloatFormat.E4M3FN ? 7 :
    format == FloatFormat.E5M2 ? 15 : 1;
  const raw = i32x4.shl(high ? i32x4.extend_high_i16x8_u(bits) : i32x4.extend_low_i16x8_u(bits), 16);
  const scaled = f32x4.mul(raw, i32x4.splat((254 - bias) << 23));
  // A dot product already performs arithmetic on every lane. A conversion
  // returns selected NaN bits directly, including the original sign.
  if (preserveNaNBits && (format == FloatFormat.E4M3FN || format == FloatFormat.E5M2)) {
    const magnitude = v128.and(raw, i32x4.splat(0x7fffffff));
    return v128.bitselect(raw, scaled, i32x4.ge_u(magnitude, i32x4.splat(0x7f800000)));
  }
  return scaled;
}

/** Convert FP6 or FP8 to the upper halves of their exact binary32 encodings. */
@inline export function decodeCompactHalfwords(codes: v128, format: FloatFormat): v128 {
  const fp6 = format == FloatFormat.E2M3 || format == FloatFormat.E3M2;
  const threeFractionBits = format == FloatFormat.E2M3 || format == FloatFormat.E4M3FN;
  const bias = format == FloatFormat.E2M3 ? 1 : format == FloatFormat.E3M2 ? 3 :
    format == FloatFormat.E4M3FN ? 7 : 15;
  const shift = threeFractionBits ? 4 : 5;
  const magnitude = v128.and(codes, i16x8.splat(fp6 ? 31 : 127));
  const sign = v128.and(i16x8.shl(codes, fp6 ? 10 : 8), i16x8.splat(<i16>0x8000));
  const shifted = i16x8.shl(magnitude, shift);
  // Subnormal corrections are measured in units of the shifted mantissa.
  // Index zero and all normal indices have zero correction.
  const corrections = threeFractionBits
    ? i8x16(0, 17, 10, 7, 4, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0)
    : i8x16(0, 5, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const adjustment = i16x8.shl(i8x16.swizzle(corrections, magnitude), shift);
  let bits = i16x8.add(i16x8.sub(shifted, adjustment), i16x8.splat(<i16>((127 - bias) << 7)));
  bits = v128.andnot(bits, i16x8.eq(magnitude, i16x8.splat(0)));
  if (format == FloatFormat.E4M3FN) {
    bits = v128.bitselect(i16x8.splat(0x7fc0), bits, i16x8.eq(magnitude, i16x8.splat(127)));
  } else if (format == FloatFormat.E5M2) {
    const nan = i16x8.gt_s(magnitude, i16x8.splat(124));
    const special = v128.or(i16x8.add(shifted, i16x8.splat(0x7000)), v128.and(nan, i16x8.splat(0x40)));
    bits = v128.bitselect(special, bits, i16x8.gt_s(magnitude, i16x8.splat(123)));
  }
  return v128.or(bits, sign);
}

@inline export function widenCompactCodes(codes: v128, format: FloatFormat, quiet: bool = false): v128 {
  switch (format) {
    case FloatFormat.E2M1: return miniFloats(codes, 3, 1, 1, false);
    case FloatFormat.E2M3: return miniFloats(codes, 5, 3, 1, false);
    case FloatFormat.E3M2: return miniFloats(codes, 5, 2, 3, false);
    case FloatFormat.E4M3FN: return miniFloats(codes, 7, 3, 7, true);
    default: return widenHalfVector(codes, quiet, 8);
  }
}

@inline function roundMiniFloatGrid(magnitude: v128, exponentBits: i32, fractionBits: i32, bias: i32, multiply: bool): v128 {
  const shift = 23 - fractionBits;
  const first = 128 - bias;
  const last = 127 + (1 << exponentBits) - bias;
  // Clamp above the final encoding bin before choosing the grid exponent.
  // The caller clamps the resulting code and handles NaNs from the original bits.
  const bounded = i32x4.min_u(magnitude, i32x4.splat(last << 23));
  const exponent = i32x4.max_u(i32x4.shr_u(bounded, 23), i32x4.splat(first));
  const grid = i32x4.shl(i32x4.add(exponent, i32x4.splat(shift)), 23);
  // One ulp of the grid is one destination step. For subnormals, use
  // the first normal exponent so the same addition rounds both paths.
  const sum = f32x4.add(bounded, grid);
  if (multiply) {
    const scale = (1 << fractionBits) - (1 << 23);
    const biasBits = -(shift << 23) - (first << fractionBits);
    const offset = i32x4.add(i32x4.mul(exponent, i32x4.splat(scale)), i32x4.splat(biasBits));
    return i32x4.add(sum, offset);
  }
  const offset = i32x4.shl(i32x4.sub(exponent, i32x4.splat(first)), fractionBits);
  return i32x4.add(i32x4.sub(sum, grid), offset);
}

// Clamp to the FP32 value of the last output code, treating reserved codes
// as ordinary encodings for this calculation. Rounding on the destination
// grid is monotone, and the cap is exactly representable on that grid.
@inline function roundCappedFloatGrid(magnitude: v128, fractionBits: i32, bias: i32, cap: i32, multiply: bool): v128 {
  const shift = 23 - fractionBits;
  const first = 128 - bias;
  const ceiling = ((first - 1) << 23) + (cap << shift);
  const bounded = i32x4.min_u(magnitude, i32x4.splat(ceiling));
  if (multiply) {
    const exponent = i32x4.max_u(i32x4.shr_u(bounded, 23), i32x4.splat(first));
    const grid = i32x4.shl(i32x4.add(exponent, i32x4.splat(shift)), 23);
    const scale = (1 << fractionBits) - (1 << 23);
    const offset = i32x4.add(i32x4.mul(exponent, i32x4.splat(scale)),
      i32x4.splat(-(shift << 23) - (first << fractionBits)));
    return i32x4.add(f32x4.add(bounded, grid), offset);
  }
  const exponent = v128.and(i32x4.max_u(bounded, i32x4.splat(first << 23)), i32x4.splat(0x7f800000));
  const grid = i32x4.add(exponent, i32x4.splat(shift << 23));
  // The grid has zero mantissa. Keep enough bits for a rounding carry
  // out of the significand before adding the destination exponent.
  const sum = v128.and(f32x4.add(bounded, grid), i32x4.splat((4 << fractionBits) - 1));
  const offset = i32x4.shr_u(i32x4.sub(exponent, i32x4.splat(first << 23)), shift);
  return i32x4.add(sum, offset);
}

@inline function encodeMiniFloats(
  values: v128, exponentBits: i32, fractionBits: i32, bias: i32, specials: i32, saturate: bool, finite: bool,
  gridSchedule: i32,
): v128 {
  const shift = 23 - fractionBits;
  const signPosition = exponentBits + fractionBits;
  const magnitude = v128.and(values, i32x4.splat(0x7fffffff));
  const signs = i32x4.shl(i32x4.shr_u(values, 31), signPosition);
  const lastCode = (1 << signPosition) - 1;
  const infinity = lastCode ^ ((1 << fractionBits) - 1);
  const maxFinite = specials == 2 ? infinity - 1 : specials == 1 ? lastCode - 1 : lastCode;
  const nanCode = specials == 2 ? infinity | (1 << (fractionBits - 1)) : specials == 1 ? lastCode : 0;
  const overflow = saturate || specials == 0 ? maxFinite : specials == 2 ? infinity : nanCode;
  const capped = gridSchedule == 3 || gridSchedule == 4;
  let result: v128;
  if (capped) {
    result = roundCappedFloatGrid(magnitude, fractionBits, bias, overflow, gridSchedule == 4);
  } else if (gridSchedule != 0) {
    result = roundMiniFloatGrid(magnitude, exponentBits, fractionBits, bias, gridSchedule == 2);
  } else {
    const roundedBias = i32x4.add(i32x4.splat((1 << (shift - 1)) - 1),
      v128.and(i32x4.shr_u(magnitude, shift), i32x4.splat(1)));
    const normal = i32x4.add(i32x4.shr_u(i32x4.add(magnitude, roundedBias), shift),
      i32x4.splat((bias - 127) << fractionBits));

    // An FP32 ulp at this bias is one compact subnormal unit.
    const minNormal = i32x4.splat((128 - bias) << 23);
    const subnormal = i32x4.lt_u(magnitude, minNormal);
    const grid = i32x4.splat((151 - bias - fractionBits) << 23);
    const fraction = i32x4.sub(f32x4.add(magnitude, grid), grid);
    result = v128.bitselect(fraction, normal, subnormal);
  }

  const bounded = capped ? result : i32x4.min_u(result, i32x4.splat(overflow));
  const code = v128.or(bounded, signs);
  if (finite) return code;
  const nan = floatNaNMask(values, magnitude);
  return v128.bitselect(i32x4.splat(nanCode), code, nan);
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
  const nan = floatNaNMask(values, magnitude);
  return v128.bitselect(i32x4.splat(0x7e00), code, nan);
}

/** Encode four FP32 lanes as right-aligned compact codes. Set finite only for proven finite lanes. */
@inline export function encodeFourFloats(
  values: v128, format: FloatFormat, saturate: bool, finite: bool = false, compactBuffer: bool = false,
): v128 {
  const explicitGrid = isDefined(AS_SIMD_MINIFLOAT_GRID) ? AS_SIMD_MINIFLOAT_GRID : 0;
  const bufferGrid = isDefined(AS_SIMD_COMPACT_BUFFER_GRID) ? AS_SIMD_COMPACT_BUFFER_GRID : 0;
  const cappedProfile = isDefined(AS_SIMD_CAPPED_BUFFER_GRID) ? AS_SIMD_CAPPED_BUFFER_GRID : 0;
  const multiplyGrid = format == FloatFormat.E4M3FN ||
    (format == FloatFormat.E3M2 && cappedProfile != 2) ||
    (format == FloatFormat.E5M2 && cappedProfile != 1);
  const grid = isDefined(AS_SIMD_MINIFLOAT_GRID) ? explicitGrid : !compactBuffer ? 0 :
    cappedProfile != 0 ? (multiplyGrid ? 4 : 3) : bufferGrid;
  switch (format) {
    case FloatFormat.E2M1: return encodeMiniFloats(values, 2, 1, 1, 0, true, finite, grid);
    case FloatFormat.E2M3: return encodeMiniFloats(values, 2, 3, 1, 0, true, finite, grid);
    case FloatFormat.E3M2: return encodeMiniFloats(values, 3, 2, 3, 0, true, finite, grid);
    case FloatFormat.E4M3FN: return encodeMiniFloats(values, 4, 3, 7, 1, saturate, finite, grid);
    case FloatFormat.E5M2: return encodeMiniFloats(values, 5, 2, 15, 2, saturate, finite, grid);
    default: return grid != 0 && (isDefined(AS_SIMD_MINIFLOAT_GRID) || cappedProfile != 0) ?
      encodeMiniFloats(values, 5, 10, 15, 2, false, finite, grid) :
      encodeHalfVector(values);
  }
}
