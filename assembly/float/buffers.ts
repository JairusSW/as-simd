import { FloatFormat, decodeFloat, encodeFloat, floatBits, fp4FloatBits } from "./formats";

/** Convert packed little-endian interchange values to FP32. */
export function decodeFloats(dst: usize, src: usize, count: usize, format: FloatFormat): void {
  const width = floatBits(format);
  if (format == FloatFormat.BF16) {
    if (ASC_FEATURE_SIMD) {
      while (count >= 8) {
        const packed = v128.load(src);
        const low = i32x4.shl(i32x4.extend_low_i16x8_u(packed), 16);
        const high = i32x4.shl(i32x4.extend_high_i16x8_u(packed), 16);
        v128.store(dst, quietNaNs(low));
        v128.store(dst, quietNaNs(high), 16);
        src += 16;
        dst += 32;
        count -= 8;
      }
    }
    while (count >= 2) {
      const packed = load<u32>(src);
      const absolute = packed & 0x7fff7fff;
      // A magnitude above infinity carries into its lane guard bit.
      const quiet = ((absolute + 0x007f007f) & 0x80008000) >> 9;
      const words = packed | quiet;
      store<u64>(dst, (u64(words & 0xffff) << 16) | (u64(words & 0xffff0000) << 32));
      src += 4;
      dst += 8;
      count -= 2;
    }
    if (count != 0) store<f32>(dst, decodeFloat(load<u16>(src), FloatFormat.BF16));
    return;
  }
  if (width == 16) {
    for (let i: usize = 0; i < count; ++i)
      store<f32>(dst + 4 * i, decodeFloat(load<u16>(src + 2 * i), format));
    return;
  }

  if (format == FloatFormat.E2M1) {
    if (ASC_FEATURE_SIMD) while (count >= 16) {
      const input = v128.load64_zero(src);
      const low = v128.and(input, i8x16.splat(15));
      const high = i8x16.shr_u(input, 4);
      const codes = i8x16.shuffle(low, high, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23);
      const fractions = i8x16.swizzle(
        i8x16(0, 0, -128, -64, 0, 64, -128, -64, 0, 0, -128, -64, 0, 64, -128, -64), codes);
      const exponents = i8x16.swizzle(
        i8x16(0, 63, 63, 63, 64, 64, 64, 64, -128, -65, -65, -65, -64, -64, -64, -64), codes);
      const first = i8x16.shuffle(fractions, exponents, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23);
      const second = i8x16.shuffle(fractions, exponents, 8, 24, 9, 25, 10, 26, 11, 27, 12, 28, 13, 29, 14, 30, 15, 31);
      v128.store(dst, i32x4.shl(i32x4.extend_low_i16x8_u(first), 16));
      v128.store(dst, i32x4.shl(i32x4.extend_high_i16x8_u(first), 16), 16);
      v128.store(dst, i32x4.shl(i32x4.extend_low_i16x8_u(second), 16), 32);
      v128.store(dst, i32x4.shl(i32x4.extend_high_i16x8_u(second), 16), 48);
      src += 8;
      dst += 64;
      count -= 16;
    }
    while (count >= 2) {
      const word = load<u8>(src);
      store<u64>(dst, u64(fp4FloatBits(word)) | (u64(fp4FloatBits(word >> 4)) << 32));
      ++src;
      dst += 8;
      count -= 2;
    }
    if (count != 0) store<u32>(dst, fp4FloatBits(load<u8>(src)));
    return;
  }

  const bytes = usize(width >> 1);
  const mask = (1 << width) - 1;
  while (count >= 4) {
    const word = loadGroup(src, width);
    const x = decodeFloat(u16(word & mask), format);
    const y = decodeFloat(u16((word >> width) & mask), format);
    const z = decodeFloat(u16((word >> (2 * width)) & mask), format);
    const w = decodeFloat(u16(word >> (3 * width)), format);
    if (ASC_FEATURE_SIMD) v128.store(dst, f32x4(x, y, z, w));
    else {
      store<f32>(dst, x);
      store<f32>(dst, y, 4);
      store<f32>(dst, z, 8);
      store<f32>(dst, w, 12);
    }
    src += bytes;
    dst += 16;
    count -= 4;
  }
  if (count != 0) {
    const word = loadTail(src, count, width);
    for (let i = 0; i < i32(count); ++i)
      store<f32>(dst + usize(4 * i), decodeFloat(u16((word >> (i * width)) & mask), format));
  }
}

/** Encode FP32 to packed little-endian interchange values. Tail padding is zero. */
export function encodeFloats(
  dst: usize, src: usize, count: usize, format: FloatFormat, saturate: bool = true,
): void {
  const width = floatBits(format);
  if (width == 16) {
    if (ASC_FEATURE_SIMD && format == FloatFormat.BF16) {
      while (count >= 8) {
        const low = roundBF16(v128.load(src));
        const high = roundBF16(v128.load(src, 16));
        v128.store(dst, i16x8.narrow_i32x4_u(low, high));
        src += 32;
        dst += 16;
        count -= 8;
      }
    }
    for (let i: usize = 0; i < count; ++i)
      store<u16>(dst + 2 * i, encodeFloat(load<f32>(src + 4 * i), format, saturate));
    return;
  }

  const bytes = usize(width >> 1);
  while (count >= 4) {
    const x = u32(encodeFloat(load<f32>(src), format, saturate));
    const y = u32(encodeFloat(load<f32>(src, 4), format, saturate));
    const z = u32(encodeFloat(load<f32>(src, 8), format, saturate));
    const w = u32(encodeFloat(load<f32>(src, 12), format, saturate));
    const word = x | (y << width) | (z << (2 * width)) | (w << (3 * width));
    if (width == 8) store<u32>(dst, word);
    else {
      store<u16>(dst, u16(word));
      if (width == 6) store<u8>(dst, u8(word >> 16), 2);
    }
    dst += bytes;
    src += 16;
    count -= 4;
  }
  if (count != 0) {
    let word: u32 = 0;
    for (let i = 0; i < i32(count); ++i)
      word |= u32(encodeFloat(load<f32>(src + usize(4 * i)), format, saturate)) << (i * width);
    const tailBytes = (i32(count) * width + 7) >> 3;
    for (let i = 0; i < tailBytes; ++i)
      store<u8>(dst + usize(i), u8(word >> (8 * i)));
  }
}

@inline function quietNaNs(bits: v128): v128 {
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  return v128.or(bits, v128.and(nan, i32x4.splat(0x00400000)));
}

@inline function roundBF16(bits: v128): v128 {
  const upper = i32x4.shr_u(bits, 16);
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = i32x4.gt_u(magnitude, i32x4.splat(0x7f800000));
  const bias = i32x4.add(i32x4.splat(0x7fff), v128.and(upper, i32x4.splat(1)));
  const rounded = i32x4.shr_u(i32x4.add(bits, bias), 16);
  return v128.bitselect(v128.or(upper, i32x4.splat(0x40)), rounded, nan);
}

@inline function loadGroup(src: usize, width: i32): u32 {
  if (width == 8) return load<u32>(src);
  const low = u32(load<u16>(src));
  return width == 6 ? low | (u32(load<u8>(src, 2)) << 16) : low;
}

@inline function loadTail(src: usize, count: usize, width: i32): u32 {
  let word: u32 = 0;
  const bytes = (i32(count) * width + 7) >> 3;
  for (let i = 0; i < bytes; ++i) word |= u32(load<u8>(src + usize(i))) << (8 * i);
  return word;
}
