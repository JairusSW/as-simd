import { decodeFloats, decodeScaledMXBlock } from "./buffers";
import { dotFormats, dotFP4Block, dotFP4BlockPairQuarterUnits, dotFP4BlockQuarterUnits, dotTable } from "./dot";
import { FloatFormat, encodeFiniteMXFloat, encodeFloat, floatBits } from "./formats";
import { encodeFourFloats, storeCompactSixteen } from "./vector";

const MX_ELEMENTS: usize = 32;
const MX_NAN: u8 = 255;

/** Decode an OCP UE8M0 scale, including the reserved NaN code. */
@inline export function decodeUE8M0(code: u8): f32 {
  if (code == MX_NAN) return reinterpret<f32>(0x7fc00000);
  return reinterpret<f32>(code == 0 ? 0x00400000 : u32(code) << 23);
}

/** Decode a scale using its original OCP MX 1.0 name. */
export { decodeUE8M0 as decodeE8M0 };

@inline function maxElementExponent(format: FloatFormat): i32 {
  switch (format) {
    case FloatFormat.E2M1:
    case FloatFormat.E2M3: return 2;
    case FloatFormat.E3M2: return 4;
    case FloatFormat.E4M3FN: return 8;
    case FloatFormat.E5M2: return 15;
    default: unreachable();
  }
  return 0;
}

/** Size of the packed element payload for one 32-element MX block. */
export function mxBlockBytes(format: FloatFormat): usize {
  maxElementExponent(format);
  return 4 * usize(floatBits(format));
}

@inline function maxU32(a: u32, b: u32): u32 {
  return a > b ? a : b;
}

@inline function largestMagnitude(src: usize): u32 {
  if (ASC_FEATURE_SIMD) {
    let max = i32x4.splat(0);
    for (let offset: usize = 0; offset < 128; offset += 16) {
      const magnitude = v128.and(v128.load(src + offset), i32x4.splat(0x7fffffff));
      max = i32x4.max_u(max, magnitude);
    }
    return maxU32(maxU32(i32x4.extract_lane(max, 0), i32x4.extract_lane(max, 1)),
      maxU32(i32x4.extract_lane(max, 2), i32x4.extract_lane(max, 3)));
  }
  let max: u32 = 0;
  for (let i: usize = 0; i < MX_ELEMENTS; ++i)
    max = maxU32(max, load<u32>(src + 4 * i) & 0x7fffffff);
  return max;
}

@inline function encodeScaledValue(value: f32, format: FloatFormat, finite: bool): u16 {
  return finite ? encodeFiniteMXFloat(value, format) : encodeFloat(value, format);
}

@inline function encodeScaledBlock(dst: usize, src: usize, format: FloatFormat, scale: f32, finite: bool): void {
  const width = floatBits(format);
  const step = usize(width >> 1);
  for (let group = 0; group < 8; ++group) {
    let x: u32, y: u32, z: u32, w: u32;
    if (ASC_FEATURE_SIMD) {
      const values = f32x4.mul(v128.load(src), f32x4.splat(scale));
      const codes = encodeFourFloats(values, format, true);
      x = i32x4.extract_lane(codes, 0);
      y = i32x4.extract_lane(codes, 1);
      z = i32x4.extract_lane(codes, 2);
      w = i32x4.extract_lane(codes, 3);
    } else {
      x = encodeScaledValue(load<f32>(src) * scale, format, finite);
      y = encodeScaledValue(load<f32>(src, 4) * scale, format, finite);
      z = encodeScaledValue(load<f32>(src, 8) * scale, format, finite);
      w = encodeScaledValue(load<f32>(src, 12) * scale, format, finite);
    }
    const bits = x | (y << width) | (z << (2 * width)) | (w << (3 * width));
    if (width == 8) store<u32>(dst, bits);
    else {
      store<u16>(dst, u16(bits));
      if (width == 6) store<u8>(dst, u8(bits >> 16), 2);
    }
    dst += step;
    src += 16;
  }
}

@inline function adjustmentThreshold(format: FloatFormat): u32 {
  switch (format) {
    case FloatFormat.E2M1: return 0x600000;
    case FloatFormat.E2M3: return 0x780000;
    case FloatFormat.E3M2:
    case FloatFormat.E5M2: return 0x700000;
    // A tie between 1.75 and 1.875 rounds down to the even significand.
    case FloatFormat.E4M3FN: return 0x680001;
    default: unreachable();
  }
  return 0;
}

@inline function finiteBlockScale(magnitude: u32, maxExponent: i32, adjustAt: u32): u8 {
  // A biased binary32 exponent already represents floor(log2(maximum))
  // plus 127. Subnormal inputs fall below the available scale range.
  const adjust = adjustAt != 0 && (magnitude & 0x7fffff) >= adjustAt;
  const exponent = i32(magnitude >> 23) - maxExponent + i32(adjust);
  return magnitude == 0 ? u8(127) : u8(exponent > 0 ? exponent : 0);
}

@inline function encodeSixteen(dst: usize, a: v128, b: v128, c: v128, d: v128, factor: v128,
  format: FloatFormat): void {
  // The caller has checked every source lane and chosen a scale that bounds
  // the scaled magnitudes below the next compact binade.
  storeCompactSixteen(dst, encodeFourFloats(f32x4.mul(a, factor), format, true, true),
    encodeFourFloats(f32x4.mul(b, factor), format, true, true),
    encodeFourFloats(f32x4.mul(c, factor), format, true, true),
    encodeFourFloats(f32x4.mul(d, factor), format, true, true), floatBits(format));
}

@inline function encodeVectorBlock(dst: usize, scales: usize, src: usize, format: FloatFormat,
  stride: usize, maxExponent: i32, adjustAt: u32): void {
  const x0 = v128.load(src), x1 = v128.load(src, 16);
  const x2 = v128.load(src, 32), x3 = v128.load(src, 48);
  const x4 = v128.load(src, 64), x5 = v128.load(src, 80);
  const x6 = v128.load(src, 96), x7 = v128.load(src, 112);
  const mask = i32x4.splat(0x7fffffff);
  const m0 = i32x4.max_u(v128.and(x0, mask), v128.and(x1, mask));
  const m1 = i32x4.max_u(v128.and(x2, mask), v128.and(x3, mask));
  const m2 = i32x4.max_u(v128.and(x4, mask), v128.and(x5, mask));
  const m3 = i32x4.max_u(v128.and(x6, mask), v128.and(x7, mask));
  const max = i32x4.max_u(i32x4.max_u(m0, m1), i32x4.max_u(m2, m3));
  let magnitude: u32;
  if (isDefined(AS_SIMD_MX_VECTOR_SCALE) && AS_SIMD_MX_VECTOR_SCALE != 0) {
    const pairs = i32x4.max_u(max, i8x16.shuffle(max, max, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7));
    const all = i32x4.max_u(pairs, i8x16.shuffle(pairs, pairs, 4, 5, 6, 7, 0, 1, 2, 3, 12, 13, 14, 15, 8, 9, 10, 11));
    magnitude = i32x4.extract_lane(all, 0);
  } else {
    magnitude = maxU32(maxU32(i32x4.extract_lane(max, 0), i32x4.extract_lane(max, 1)),
      maxU32(i32x4.extract_lane(max, 2), i32x4.extract_lane(max, 3)));
  }
  if (magnitude >= 0x7f800000) {
    store<u8>(scales, MX_NAN);
    memory.fill(dst, 0, stride);
    return;
  }
  const scale = finiteBlockScale(magnitude, maxExponent, adjustAt);
  store<u8>(scales, scale);
  // Finite inputs give a scale code at most 253, including the optional
  // adjustment. The reciprocal always has a normal binary32 encoding.
  const factor = i32x4.splat((254 - i32(scale)) << 23);
  encodeSixteen(dst, x0, x1, x2, x3, factor, format);
  encodeSixteen(dst + (stride >> 1), x4, x5, x6, x7, factor, format);
}

/** Quantize FP32 into 32-element MX blocks with separate UE8M0 scale bytes. */
@inline export function encodeMX(
  dst: usize, scales: usize, src: usize, blocks: usize, format: FloatFormat,
): void {
  encodeMXBlocks(dst, scales, src, blocks, format, 0);
}

/** Quantize MX blocks using a saturation-avoidance exponent adjustment allowed by OCP MX 1.1. */
@inline export function encodeMXAdjusted(
  dst: usize, scales: usize, src: usize, blocks: usize, format: FloatFormat,
): void {
  encodeMXBlocks(dst, scales, src, blocks, format, adjustmentThreshold(format));
}

@inline function encodeMXBlocks(
  dst: usize, scales: usize, src: usize, blocks: usize, format: FloatFormat, adjustAt: u32,
): void {
  const stride = mxBlockBytes(format);
  const maxExponent = maxElementExponent(format);
  if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 &&
      (ASC_FEATURE_SIMD || !isDefined(AS_SIMD_MX_FINITE_ROUND) || AS_SIMD_MX_FINITE_ROUND != 0)) {
    const srcEnd = u64(src) + u64(blocks) * 128;
    const dstEnd = u64(dst) + u64(blocks) * stride;
    const scaleEnd = u64(scales) + blocks;
    const limit = u64(memory.size()) << 16;
    // A later read cannot observe packed stores on disjoint spans. A bounds
    // check also preserves partial writes before traps on the original path.
    if (srcEnd <= limit && dstEnd <= limit && scaleEnd <= limit &&
        (srcEnd <= u64(dst) || dstEnd <= u64(src)) &&
        (srcEnd <= u64(scales) || scaleEnd <= u64(src)) &&
        (dstEnd <= u64(scales) || scaleEnd <= u64(dst))) {
      if (ASC_FEATURE_SIMD) {
        for (let i: usize = 0; i < blocks; ++i) {
          encodeVectorBlock(dst, scales + i, src, format, stride, maxExponent, adjustAt);
          src += 128;
          dst += stride;
        }
      } else {
        encodeSequentialBlocks(dst, scales, src, blocks, format, stride, maxExponent, adjustAt, true);
      }
      return;
    }
  }
  encodeSequentialBlocks(dst, scales, src, blocks, format, stride, maxExponent, adjustAt, false);
}

@inline function encodeSequentialBlocks(dst: usize, scales: usize, src: usize, blocks: usize,
  format: FloatFormat, stride: usize, maxExponent: i32, adjustAt: u32, finite: bool): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const magnitude = largestMagnitude(src);
    if (magnitude >= 0x7f800000) {
      store<u8>(scales + i, MX_NAN);
      memory.fill(dst, 0, stride);
    } else {
      const scale = finiteBlockScale(magnitude, maxExponent, adjustAt);
      store<u8>(scales + i, scale);
      // The block scale bounds finite scaled values below the next
      // compact binade. Disjoint spans keep later source values intact.
      encodeScaledBlock(dst, src, format, decodeUE8M0(u8(254 - scale)), finite);
    }
    src += 128;
    dst += stride;
  }
}

/** Widen MX blocks to FP32. A NaN scale makes every value in that block NaN. */
export function decodeMX(
  dst: usize, src: usize, scales: usize, blocks: usize, format: FloatFormat,
): void {
  const stride = mxBlockBytes(format);
  // The two-pass path leaves the original unscaled prefix if a load or
  // store traps partway through a block. Keep that path for unchecked spans.
  const srcEnd = u64(src) + u64(blocks) * stride;
  const dstEnd = u64(dst) + u64(blocks) * 128;
  const limit = u64(memory.size()) << 16;
  const fused = sizeof<usize>() == 4 && srcEnd <= limit && dstEnd <= limit &&
    (srcEnd <= u64(dst) || dstEnd <= u64(src));
  for (let i: usize = 0; i < blocks; ++i) {
    const code = load<u8>(scales + i);
    if (code == MX_NAN) {
      for (let offset: usize = 0; offset < 128; offset += 4)
        store<u32>(dst + offset, 0x7fc00000);
    } else if (code != 127 && fused) {
      decodeScaledMXBlock(dst, src, format, decodeUE8M0(code));
    } else {
      decodeFloats(dst, src, MX_ELEMENTS, format);
      if (code != 127) {
        const scale = decodeUE8M0(code);
        if (ASC_FEATURE_SIMD) {
          const factors = f32x4.splat(scale);
          for (let offset: usize = 0; offset < 128; offset += 16)
            v128.store(dst + offset, f32x4.mul(v128.load(dst + offset), factors));
        } else {
          for (let offset: usize = 0; offset < 128; offset += 4)
            store<f32>(dst + offset, load<f32>(dst + offset) * scale);
        }
      }
    }
    src += stride;
    dst += 128;
  }
}

@inline function scaleFP4QuarterUnits(sum: i32, exponent: u32): f64 {
  // Every 32-element block sums to at most 4608 quarter units in magnitude.
  // The quarter adjustment subtracts 2 from the binary64 exponent bias.
  if (isDefined(AS_SIMD_MX_FP4_SCALE) && AS_SIMD_MX_FP4_SCALE == 2) {
    const magnitude = u32(abs(sum));
    const shift = clz<u32>(magnitude);
    const fraction = u64((magnitude << shift) & 0x7fffffff) << 21;
    const bits = (u64(exponent + 31 - shift) << 52) | fraction | (u64(u32(sum) >> 31) << 63);
    return reinterpret<f64>(select<u64>(bits, 0, sum != 0));
  }
  if (isDefined(AS_SIMD_MX_FP4_SCALE) && AS_SIMD_MX_FP4_SCALE == 3) {
    // Build two values in the same binade with a common offset and subtract
    // them exactly. Their FP64 ulp is the scaled size of one quarter unit.
    const base = u64(exponent + 52) << 52;
    return reinterpret<f64>(base | u64(sum + 8192)) - reinterpret<f64>(base | 8192);
  }
  return f64(sum) * reinterpret<f64>(u64(exponent) << 52);
}

@inline function scaledFP4Block(a: usize, b: usize, exponent: u32): f64 {
  if (isDefined(AS_SIMD_MX_FP4_SCALE) && AS_SIMD_MX_FP4_SCALE != 0)
    return scaleFP4QuarterUnits(dotFP4BlockQuarterUnits(a, b), exponent + 767);
  return f64(dotFP4Block(a, b)) * reinterpret<f64>(u64(exponent + 769) << 52);
}

@inline function fp4ScalePair(total: f64, a: usize, b: usize, left: u32, right: u32): f64 {
  total += scaledFP4Block(a, b, (left & 255) + (right & 255));
  return total + scaledFP4Block(a + 16, b + 16, (left >> 8) + (right >> 8));
}

@inline function fp4BiasedScalePair(total: f64, a: usize, b: usize, first: u32, second: u32): f64 {
  if (ASC_FEATURE_SIMD && AS_SIMD_MX_FP4_PIPELINE >= 2) {
    const sums = f64x2.convert_low_i32x4_s(dotFP4BlockPairQuarterUnits(a, b, AS_SIMD_MX_FP4_PIPELINE == 3));
    const scales = i64x2.replace_lane(i64x2.splat(i64(first) << 52), 1, i64(second) << 52);
    const scaled = f64x2.mul(sums, scales);
    // Preserve the scalar accumulation order across the two blocks.
    total += f64x2.extract_lane(scaled, 0);
    return total + f64x2.extract_lane(scaled, 1);
  }
  total += scaleFP4QuarterUnits(dotFP4BlockQuarterUnits(a, b), first);
  return total + scaleFP4QuarterUnits(dotFP4BlockQuarterUnits(a + 16, b + 16), second);
}

/** Sum scaled MX block products in FP64, then round the final result to FP32. */
@inline export function dotMX(
  a: usize, aScales: usize, b: usize, bScales: usize, blocks: usize,
  aFormat: FloatFormat, bFormat: FloatFormat,
): f32 {
  const aStride = mxBlockBytes(aFormat), bStride = mxBlockBytes(bFormat);
  const aTable = dotTable(aFormat), bTable = aFormat == bFormat ? aTable : dotTable(bFormat);
  let total: f64 = 0;
  let i: usize = 0;
  if (isDefined(AS_SIMD_MX_FP4_GROUP) && AS_SIMD_MX_FP4_GROUP != 0 &&
      sizeof<usize>() == 4 && !ASC_FEATURE_THREADS &&
      aFormat == FloatFormat.E2M1 && bFormat == FloatFormat.E2M1) {
    const width: usize = AS_SIMD_MX_FP4_GROUP == 4 ? 4 : 2;
    const memoryBytes = u64(memory.size()) << 16;
    if (u64(aScales) + blocks <= memoryBytes && u64(bScales) + blocks <= memoryBytes) {
      for (; blocks - i >= width; i += width) {
        const left = width == 4 ? load<u32>(aScales + i) : u32(load<u16>(aScales + i));
        const right = width == 4 ? load<u32>(bScales + i) : u32(load<u16>(bScales + i));
        // A set high bit in a complemented byte's zero test signals a scale
        // of 255. Resume the original order for NaNs and any preceding traps.
        const nan = ((~left - 0x01010101) & left) | ((~right - 0x01010101) & right);
        if (nan & 0x80808080) break;
        if (isDefined(AS_SIMD_MX_FP4_PIPELINE) && AS_SIMD_MX_FP4_PIPELINE != 0) {
          // Each exponent plus its bias fits in 11 bits. Spaced halfwords
          // let two GP additions compute four independent biased exponents.
          const even = (left & 0x00ff00ff) + (right & 0x00ff00ff) + 0x02ff02ff;
          const odd = ((left >> 8) & 0x00ff00ff) + ((right >> 8) & 0x00ff00ff) + 0x02ff02ff;
          total = fp4BiasedScalePair(total, a, b, even & 65535, odd & 65535);
          if (width == 4) total = fp4BiasedScalePair(total, a + 32, b + 32, even >> 16, odd >> 16);
        } else {
          total = fp4ScalePair(total, a, b, left & 65535, right & 65535);
          if (width == 4) total = fp4ScalePair(total, a + 32, b + 32, left >> 16, right >> 16);
        }
        a += width << 4;
        b += width << 4;
      }
    }
  }
  for (; i < blocks; ++i) {
    const left = load<u8>(aScales + i), right = load<u8>(bScales + i);
    if (left == MX_NAN || right == MX_NAN) return reinterpret<f32>(0x7fc00000);
    const fp4 = aFormat == FloatFormat.E2M1 && bFormat == FloatFormat.E2M1;
    if (isDefined(AS_SIMD_MX_FP4_SCALE) && AS_SIMD_MX_FP4_SCALE != 0 && fp4) {
      total += scaleFP4QuarterUnits(dotFP4BlockQuarterUnits(a, b), u32(left) + u32(right) + 767);
    } else {
      const product = fp4 ? dotFP4Block(a, b) : dotFormats(a, b, MX_ELEMENTS, aFormat, bFormat, aTable, bTable);
      // 1023 - 254 converts the sum of the UE8M0 exponents into FP64 bias.
      const scale = reinterpret<f64>(u64(u32(left) + u32(right) + 769) << 52);
      total += f64(product) * scale;
    }
    a += aStride;
    b += bStride;
  }
  return f32(total);
}
