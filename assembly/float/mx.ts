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

/** Quantize FP32 into 32-element MX blocks with separate E8M0 scale bytes. */
@inline export function encodeMX(
  dst: usize, scales: usize, src: usize, blocks: usize, format: FloatFormat,
): void {
  const stride = mxBlockBytes(format);
  const maxExponent = maxElementExponent(format);
  for (let i: usize = 0; i < blocks; ++i) {
    const magnitude = largestMagnitude(src);
    if (magnitude >= 0x7f800000) {
      store<u8>(scales + i, MX_NAN);
      memory.fill(dst, 0, stride);
    } else {
      // The f32 biased exponent already expresses floor(log2(maximum))
      // plus 127. FP32 subnormals always fall below the available scale range.
      const exponent = i32(magnitude >> 23) - maxExponent;
      const scale = magnitude == 0 ? u8(127) : u8(exponent > 0 ? exponent : 0);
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
