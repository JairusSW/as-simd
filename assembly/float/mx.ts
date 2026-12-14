import { decodeFloats, decodeScaledMXBlock } from "./buffers";
import { dotFormats, dotFP4Block, dotTable } from "./dot";
import { FloatFormat, encodeFloat, floatBits } from "./formats";
import { encodeFourFloats } from "./vector";

const MX_ELEMENTS: usize = 32;
const MX_NAN: u8 = 255;

/** E8M0 biased powers of two, including the reserved NaN code. */
@inline export function decodeE8M0(code: u8): f32 {
  if (code == MX_NAN) return reinterpret<f32>(0x7fc00000);
  return reinterpret<f32>(code == 0 ? 0x00400000 : u32(code) << 23);
}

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

@inline function encodeScaledBlock(dst: usize, src: usize, format: FloatFormat, scale: f32): void {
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
      x = encodeFloat(load<f32>(src) * scale, format);
      y = encodeFloat(load<f32>(src, 4) * scale, format);
      z = encodeFloat(load<f32>(src, 8) * scale, format);
      w = encodeFloat(load<f32>(src, 12) * scale, format);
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

@inline function encodePair(dst: usize, x: v128, y: v128, factor: v128, format: FloatFormat): void {
  const low = encodeFourFloats(f32x4.mul(x, factor), format, true);
  const high = encodeFourFloats(f32x4.mul(y, factor), format, true);
  const narrow = i16x8.narrow_i32x4_u(low, high);
  const width = floatBits(format);
  if (width == 8) {
    const bytes = i8x16.shuffle(narrow, narrow, 0, 2, 4, 6, 8, 10, 12, 14, 0, 0, 0, 0, 0, 0, 0, 0);
    v128.store64_lane(dst, bytes, 0);
  } else {
    // Each 32-bit lane contains two adjacent codes in little-endian order.
    const weights = i32x4.splat((1 << (16 + width)) | 1);
    const pairs = i32x4.dot_i16x8_s(narrow, weights);
    if (width == 4) {
      const bytes = i8x16.shuffle(pairs, pairs, 0, 4, 8, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      v128.store32_lane(dst, bytes, 0);
    } else {
      // Each u64 initially holds a 12-bit pair at offsets 0 and 32.
      const words = v128.or(pairs, i64x2.shr_u(pairs, 20));
      const bytes = i8x16.shuffle(words, words, 0, 1, 2, 8, 9, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      v128.store32_lane(dst, bytes, 0);
      v128.store16_lane(dst, bytes, 2, 4);
    }
  }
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
  const magnitude = maxU32(maxU32(i32x4.extract_lane(max, 0), i32x4.extract_lane(max, 1)),
    maxU32(i32x4.extract_lane(max, 2), i32x4.extract_lane(max, 3)));
  if (magnitude >= 0x7f800000) {
    store<u8>(scales, MX_NAN);
    memory.fill(dst, 0, stride);
    return;
  }
  const scale = finiteBlockScale(magnitude, maxExponent, adjustAt);
  store<u8>(scales, scale);
  const factor = f32x4.splat(decodeE8M0(u8(254 - scale)));
  const step = stride >> 2;
  encodePair(dst, x0, x1, factor, format);
  encodePair(dst + step, x2, x3, factor, format);
  encodePair(dst + 2 * step, x4, x5, factor, format);
  encodePair(dst + 3 * step, x6, x7, factor, format);
}

/** Quantize FP32 into 32-element MX blocks with separate E8M0 scale bytes. */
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
  if (ASC_FEATURE_SIMD && !ASC_FEATURE_THREADS && sizeof<usize>() == 4) {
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
      for (let i: usize = 0; i < blocks; ++i) {
        encodeVectorBlock(dst, scales + i, src, format, stride, maxExponent, adjustAt);
        src += 128;
        dst += stride;
      }
      return;
    }
  }
  for (let i: usize = 0; i < blocks; ++i) {
    const magnitude = largestMagnitude(src);
    if (magnitude >= 0x7f800000) {
      store<u8>(scales + i, MX_NAN);
      memory.fill(dst, 0, stride);
    } else {
      const scale = finiteBlockScale(magnitude, maxExponent, adjustAt);
      store<u8>(scales + i, scale);
      encodeScaledBlock(dst, src, format, decodeE8M0(u8(254 - scale)));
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
      decodeScaledMXBlock(dst, src, format, decodeE8M0(code));
    } else {
      decodeFloats(dst, src, MX_ELEMENTS, format);
      if (code != 127) {
        const scale = decodeE8M0(code);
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

/** Sum scaled MX block products in FP64, then round the final result to FP32. */
@inline export function dotMX(
  a: usize, aScales: usize, b: usize, bScales: usize, blocks: usize,
  aFormat: FloatFormat, bFormat: FloatFormat,
): f32 {
  const aStride = mxBlockBytes(aFormat), bStride = mxBlockBytes(bFormat);
  const aTable = dotTable(aFormat), bTable = aFormat == bFormat ? aTable : dotTable(bFormat);
  let total: f64 = 0;
  for (let i: usize = 0; i < blocks; ++i) {
    const left = load<u8>(aScales + i), right = load<u8>(bScales + i);
    if (left == MX_NAN || right == MX_NAN) return reinterpret<f32>(0x7fc00000);
    const product = aFormat == FloatFormat.E2M1 && bFormat == FloatFormat.E2M1
      ? dotFP4Block(a, b) : dotFormats(a, b, MX_ELEMENTS, aFormat, bFormat, aTable, bTable);
    // 1023 - 254 converts the sum of the E8M0 exponents into FP64 bias.
    const scale = reinterpret<f64>(u64(u32(left) + u32(right) + 769) << 52);
    total += f64(product) * scale;
    a += aStride;
    b += bStride;
  }
  return f32(total);
}
