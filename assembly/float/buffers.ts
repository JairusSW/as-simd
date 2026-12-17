import { FloatFormat, convertFloat16ToFP8, decodeFloat, encodeFloat, floatBits, fp4FloatBits, loadFourCodes } from "./formats";
import { lookupFloatBits, smallFloatTable } from "./tables";
import {
  decodeCompactHalfwords, encodeFourFloats, floatNaNMask, loadEightCompactCodes, loadFourFloats, prepareCompactCodes,
  quietNaNs, storeCompactSixteen,
  widenPreparedCompact,
} from "./vector";

/** Convert packed little-endian interchange values to FP32. */
export function decodeFloats(dst: usize, src: usize, count: usize, format: FloatFormat): void {
  if (format == FloatFormat.BF16) {
    if (ASC_FEATURE_SIMD) {
      let narrow = false;
      if (isDefined(AS_SIMD_BF16_PREQUIET) && AS_SIMD_BF16_PREQUIET == 1) narrow = true;
      while (count >= 8) {
        let packed = v128.load(src);
        if (narrow) {
          // Clear the sign for classification, then set the quiet bit on
          // the original lane so its sign and payload survive widening.
          const magnitude = v128.and(packed, i16x8.splat(0x7fff));
          const nan = i16x8.gt_s(magnitude, i16x8.splat(0x7f80));
          packed = v128.or(packed, v128.and(nan, i16x8.splat(0x0040)));
        }
        const low = i32x4.shl(i32x4.extend_low_i16x8_u(packed), 16);
        const high = i32x4.shl(i32x4.extend_high_i16x8_u(packed), 16);
        v128.store(dst, narrow ? low : quietNaNs(low));
        v128.store(dst, narrow ? high : quietNaNs(high), 16);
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
  if (format == FloatFormat.E2M1) { decodeFP4(dst, src, count, false, 1); return; }

  switch (format) {
    case FloatFormat.E2M3: decodeGroups(dst, src, count, FloatFormat.E2M3); return;
    case FloatFormat.E3M2: decodeGroups(dst, src, count, FloatFormat.E3M2); return;
    case FloatFormat.E4M3FN: decodeGroups(dst, src, count, FloatFormat.E4M3FN); return;
    case FloatFormat.E5M2: decodeGroups(dst, src, count, FloatFormat.E5M2); return;
    case FloatFormat.F16: decodeGroups(dst, src, count, FloatFormat.F16); return;
    default: unreachable();
  }
}

@inline export function decodeScaledMXBlock(dst: usize, src: usize, format: FloatFormat, factor: f32): void {
  switch (format) {
    case FloatFormat.E2M1: decodeFP4(dst, src, 32, true, factor); return;
    case FloatFormat.E2M3: decodeGroups(dst, src, 32, FloatFormat.E2M3, true, factor); return;
    case FloatFormat.E3M2: decodeGroups(dst, src, 32, FloatFormat.E3M2, true, factor); return;
    case FloatFormat.E4M3FN: decodeGroups(dst, src, 32, FloatFormat.E4M3FN, true, factor); return;
    case FloatFormat.E5M2: decodeGroups(dst, src, 32, FloatFormat.E5M2, true, factor); return;
    default: unreachable();
  }
}

@inline function scaleFloatVector(values: v128, scaled: bool, scale: v128): v128 {
  return scaled ? f32x4.mul(values, scale) : values;
}

@inline function storeFloatPair(dst: usize, lo: u32, hi: u32, scaled: bool, factor: f32): void {
  if (scaled) {
    store<f32>(dst, reinterpret<f32>(lo) * factor);
    store<f32>(dst, reinterpret<f32>(hi) * factor, 4);
  } else store<u64>(dst, u64(lo) | (u64(hi) << 32));
}

@inline function decodeFP4(dst: usize, src: usize, count: usize, scaled: bool, factor: f32): void {
  if (ASC_FEATURE_SIMD) {
    const scale = f32x4.splat(factor);
    while (count >= 16) {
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
      v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_low_i16x8_u(first), 16), scaled, scale));
      v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_high_i16x8_u(first), 16), scaled, scale), 16);
      v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_low_i16x8_u(second), 16), scaled, scale), 32);
      v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_high_i16x8_u(second), 16), scaled, scale), 48);
      src += 8;
      dst += 64;
      count -= 16;
    }
  }
  while (count >= 2) {
    const word = load<u8>(src);
    storeFloatPair(dst, fp4FloatBits(word), fp4FloatBits(word >> 4), scaled, factor);
    ++src;
    dst += 8;
    count -= 2;
  }
  if (count != 0) {
    const value = reinterpret<f32>(fp4FloatBits(load<u8>(src)));
    store<f32>(dst, scaled ? value * factor : value);
  }
}

@inline function decodeGroups(
  dst: usize, src: usize, count: usize, format: FloatFormat, scaled: bool = false, factor: f32 = 1,
): void {
  const width = floatBits(format);
  const bytes = usize(width >> 1);
  if (ASC_FEATURE_SIMD) {
    const scale = f32x4.splat(factor);
    let integer = false;
    if (isDefined(AS_SIMD_COMPACT_INTEGER_DECODE) && AS_SIMD_COMPACT_INTEGER_DECODE != 0) integer = !scaled;
    let grouped = false;
    if (isDefined(AS_SIMD_COMPACT_GROUP_DECODE) && AS_SIMD_COMPACT_GROUP_DECODE != 0) grouped = true;
    if ((integer || grouped) &&
        width < 16 && !ASC_FEATURE_THREADS && sizeof<usize>() == 4 && count >= (integer ? 64 : 8)) {
      const dstEnd = u64(dst) + u64(count) * 4;
      const srcEnd = u64(src) + ((u64(count) * width + 7) >> 3);
      const limit = u64(memory.size()) << 16;
      // The original groups store four values before attempting the next
      // load. Keep that ordering for overlap and potentially trapping spans.
      if (dstEnd <= limit && srcEnd <= limit && (dstEnd <= u64(src) || srcEnd <= u64(dst))) {
        do {
          const packed = loadEightCompactCodes(src, width);
          if (integer) {
            const bits = decodeCompactHalfwords(packed, format);
            v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_low_i16x8_u(bits), 16), scaled, scale));
            v128.store(dst, scaleFloatVector(i32x4.shl(i32x4.extend_high_i16x8_u(bits), 16), scaled, scale), 16);
          } else {
            const bits = prepareCompactCodes(packed, format, true);
            v128.store(dst, scaleFloatVector(widenPreparedCompact(bits, false, format, true), scaled, scale));
            v128.store(dst, scaleFloatVector(widenPreparedCompact(bits, true, format, true), scaled, scale), 16);
          }
          src += 2 * bytes;
          dst += 32;
          count -= 8;
        } while (count >= 8);
      }
    }
    while (count >= 4) {
      v128.store(dst, scaleFloatVector(loadFourFloats(src, format, true), scaled, scale));
      src += bytes;
      dst += 16;
      count -= 4;
    }
  } else {
    const table = width < 16 ? smallFloatTable(format) : 0;
    while (count >= 4) {
      const word = loadFourCodes(src, width);
      if (scaled) {
        storeFloatPair(dst, lookupFloatBits(u32(word), width, table),
          lookupFloatBits(u32(word >> width), width, table), scaled, factor);
        storeFloatPair(dst + 8, lookupFloatBits(u32(word >> (2 * width)), width, table),
          lookupFloatBits(u32(word >> (3 * width)), width, table), scaled, factor);
      } else if (width < 16) {
        store<u64>(dst, decodePair(u32(word), width, table));
        store<u64>(dst, decodePair(u32(word) >> (2 * width), width, table), 8);
      } else {
        store<f32>(dst, decodeFloat(u16(word), format));
        store<f32>(dst, decodeFloat(u16(word >> width), format), 4);
        store<f32>(dst, decodeFloat(u16(word >> (2 * width)), format), 8);
        store<f32>(dst, decodeFloat(u16(word >> (3 * width)), format), 12);
      }
      src += bytes;
      dst += 16;
      count -= 4;
    }
  }
  if (width == 16) {
    for (let i: usize = 0; i < count; ++i)
      store<f32>(dst + 4 * i, decodeFloat(load<u16>(src + 2 * i), format));
  } else if (count != 0) {
    const word = loadTail(src, count, width);
    for (let i = 0; i < i32(count); ++i) {
      const value = decodeFloat(u16(word >> (i * width)), format);
      store<f32>(dst + usize(4 * i), scaled ? value * factor : value);
    }
  }
}

@inline function decodePair(codes: u32, width: i32, table: usize): u64 {
  const lo = lookupFloatBits(codes, width, table);
  const hi = lookupFloatBits(codes >> width, width, table);
  return u64(lo) | (u64(hi) << 32);
}

/** Encode FP32 to packed little-endian interchange values. Tail padding is zero. */
export function encodeFloats(
  dst: usize, src: usize, count: usize, format: FloatFormat, saturate: bool = true,
): void {
  switch (format) {
    case FloatFormat.E2M1: encodeGroups(dst, src, count, FloatFormat.E2M1, true); return;
    case FloatFormat.E2M3: encodeGroups(dst, src, count, FloatFormat.E2M3, true); return;
    case FloatFormat.E3M2: encodeGroups(dst, src, count, FloatFormat.E3M2, true); return;
    case FloatFormat.E4M3FN: encodeGroups(dst, src, count, FloatFormat.E4M3FN, saturate); return;
    case FloatFormat.E5M2: encodeGroups(dst, src, count, FloatFormat.E5M2, saturate); return;
    case FloatFormat.F16: encodeGroups(dst, src, count, FloatFormat.F16, false); return;
    case FloatFormat.BF16: encodeBF16(dst, src, count); return;
    default: unreachable();
  }
}

@inline function encodeBF16(dst: usize, src: usize, count: usize): void {
  if (ASC_FEATURE_SIMD) {
    while (count >= 8) {
      const x = v128.load(src);
      let packed: v128;
      if (isDefined(AS_SIMD_BF16_ENCODE) && AS_SIMD_BF16_ENCODE == 2 && !ASC_FEATURE_THREADS) {
        const low = roundBF16(x);
        const a = roundBF16Pair(load<u64>(src, 16));
        const b = roundBF16Pair(load<u64>(src, 24));
        packed = i64x2.replace_lane(i16x8.narrow_i32x4_u(low, low), 1, i64(u64(a) | (u64(b) << 32)));
      } else if (isDefined(AS_SIMD_BF16_ENCODE) && AS_SIMD_BF16_ENCODE == 3) {
        const low = roundBF16Upper(x);
        const high = roundBF16Upper(v128.load(src, 16));
        packed = i8x16.shuffle(low, high, 2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31);
      } else {
        packed = i16x8.narrow_i32x4_u(roundBF16(x), roundBF16(v128.load(src, 16)));
      }
      v128.store(dst, packed);
      src += 32;
      dst += 16;
      count -= 8;
    }
  }
  if ((!isDefined(AS_SIMD_BF16_ENCODE) || AS_SIMD_BF16_ENCODE != 0) &&
      !ASC_FEATURE_SIMD && !ASC_FEATURE_THREADS && sizeof<usize>() == 4 && count >= 2) {
    const srcEnd = u64(src) + u64(count) * 4;
    const dstEnd = u64(dst) + u64(count) * 2;
    const limit = u64(memory.size()) << 16;
    // Forward overlap can change the next input. A trapping span can also
    // expose the first store of a pair, so keep the original loop there.
    if (srcEnd <= limit && dstEnd <= limit && (dst <= src || srcEnd <= u64(dst))) {
      do {
        store<u32>(dst, roundBF16Pair(load<u64>(src)));
        src += 8;
        dst += 4;
        count -= 2;
      } while (count >= 2);
    }
  }
  for (let i: usize = 0; i < count; ++i)
    store<u16>(dst + 2 * i, encodeFloat(load<f32>(src + 4 * i), FloatFormat.BF16));
}

@inline function encodeGroups(dst: usize, src: usize, count: usize, format: FloatFormat, saturate: bool): void {
  const width = floatBits(format);
  if (width == 16) {
    if (ASC_FEATURE_SIMD) {
      while (count >= 8) {
        const x = v128.load(src), y = v128.load(src, 16);
        const low = encodeFourFloats(x, format, saturate, false, true);
        const high = encodeFourFloats(y, format, saturate, false, true);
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
  if (ASC_FEATURE_SIMD && !ASC_FEATURE_THREADS && sizeof<usize>() == 4 && count >= 16) {
    const srcEnd = u64(src) + u64(count) * 4;
    const dstEnd = u64(dst) + ((u64(count) * width + 7) >> 3);
    const limit = u64(memory.size()) << 16;
    // Loading a new group before writing the previous one requires disjoint,
    // in-bounds spans. The four-code path retains the original store order.
    if (srcEnd <= limit && dstEnd <= limit && (srcEnd <= u64(dst) || dstEnd <= u64(src))) {
      do {
        const a = encodeFourFloats(v128.load(src), format, saturate, false, true);
        const b = encodeFourFloats(v128.load(src, 16), format, saturate, false, true);
        const c = encodeFourFloats(v128.load(src, 32), format, saturate, false, true);
        const d = encodeFourFloats(v128.load(src, 48), format, saturate, false, true);
        storeCompactSixteen(dst, a, b, c, d, width);
        src += 64;
        dst += bytes * 4;
        count -= 16;
      } while (count >= 16);
    }
  }
  while (count >= 4) {
    let word: u32;
    if (ASC_FEATURE_SIMD) {
      const codes = encodeFourFloats(v128.load(src), format, saturate, false, true);
      if (width == 8) {
        word = u32(i32x4.extract_lane(i8x16.shuffle(codes, codes, 0, 4, 8, 12, 0, 0, 0, 0,
          0, 0, 0, 0, 0, 0, 0, 0), 0));
      } else {
        word = u32(i32x4.extract_lane(codes, 0) | (i32x4.extract_lane(codes, 1) << width) |
          (i32x4.extract_lane(codes, 2) << (2 * width)) | (i32x4.extract_lane(codes, 3) << (3 * width)));
      }
    } else {
      const x = u32(encodeFloat(load<f32>(src), format, saturate));
      const y = u32(encodeFloat(load<f32>(src, 4), format, saturate));
      const z = u32(encodeFloat(load<f32>(src, 8), format, saturate));
      const w = u32(encodeFloat(load<f32>(src, 12), format, saturate));
      word = x | (y << width) | (z << (2 * width)) | (w << (3 * width));
    }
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

/** Convert packed little-endian binary16 or bfloat16 to one OCP FP8 byte per element. */
export function convertFloat16BufferToFP8(
  dst: usize, src: usize, count: usize, source: FloatFormat, destination: FloatFormat, saturate: bool = true,
): void {
  if (source == FloatFormat.F16) {
    if (destination == FloatFormat.E4M3FN) convertToFP8Groups(dst, src, count, FloatFormat.F16, FloatFormat.E4M3FN, saturate);
    else if (destination == FloatFormat.E5M2) convertToFP8Groups(dst, src, count, FloatFormat.F16, FloatFormat.E5M2, saturate);
    else unreachable();
  } else if (source == FloatFormat.BF16) {
    if (destination == FloatFormat.E4M3FN) convertToFP8Groups(dst, src, count, FloatFormat.BF16, FloatFormat.E4M3FN, saturate);
    else if (destination == FloatFormat.E5M2) convertToFP8Groups(dst, src, count, FloatFormat.BF16, FloatFormat.E5M2, saturate);
    else unreachable();
  } else unreachable();
}

@inline function convertToFP8Groups(
  dst: usize, src: usize, count: usize, source: FloatFormat, destination: FloatFormat, saturate: bool,
): void {
  if (!ASC_FEATURE_SIMD && !ASC_FEATURE_THREADS && sizeof<usize>() == 4 &&
      (!isDefined(AS_SIMD_HALF_E5M2_WORDS) || AS_SIMD_HALF_E5M2_WORDS != 0) &&
      source == FloatFormat.F16 && destination == FloatFormat.E5M2 && count >= 4) {
    const sourceEnd = u64(src) + 2 * u64(count);
    const destinationEnd = u64(dst) + u64(count);
    const limit = u64(memory.size()) << 16;
    // Keep the scalar store order on trapping spans and on forward
    // overlaps that can change a later input.
    if (sourceEnd <= limit && destinationEnd <= limit && (dst <= src || sourceEnd <= u64(dst))) {
      while (count >= 8) {
        const lo = halfToE5M2Word(load<u64>(src), saturate);
        const hi = halfToE5M2Word(load<u64>(src, 8), saturate);
        store<u64>(dst, u64(lo) | (u64(hi) << 32));
        src += 16;
        dst += 8;
        count -= 8;
      }
      if (count >= 4) {
        store<u32>(dst, halfToE5M2Word(load<u64>(src), saturate));
        src += 8;
        dst += 4;
        count -= 4;
      }
    }
  }
  if (ASC_FEATURE_SIMD) {
    if (source == FloatFormat.F16 && destination == FloatFormat.E5M2) {
      const limit = i16x8.splat(saturate ? 0x7b : 0x7c);
      const overflow = i16x8.splat(saturate ? 0x7b7f : 0x7fff);
      while (count >= 16) {
        let packed: v128;
        if (isDefined(AS_SIMD_HALF_E5M2_WORDS) && AS_SIMD_HALF_E5M2_WORDS == 3) {
          const low = roundSignedHalfToE5M2(v128.load(src), overflow);
          const high = roundSignedHalfToE5M2(v128.load(src, 16), overflow);
          packed = i8x16.narrow_i16x8_u(low, high);
        } else if (isDefined(AS_SIMD_HALF_E5M2_WORDS) && AS_SIMD_HALF_E5M2_WORDS == 2 && !ASC_FEATURE_THREADS) {
          const low = halfToE5M2Vector(v128.load(src), limit);
          const a = halfToE5M2Word(load<u64>(src, 16), saturate);
          const b = halfToE5M2Word(load<u64>(src, 24), saturate);
          packed = i64x2.replace_lane(i8x16.narrow_i16x8_u(low, low), 1, i64(u64(a) | (u64(b) << 32)));
        } else {
          const low = halfToE5M2Vector(v128.load(src), limit);
          const high = halfToE5M2Vector(v128.load(src, 16), limit);
          packed = i8x16.narrow_i16x8_u(low, high);
        }
        v128.store(dst, packed);
        src += 32;
        dst += 16;
        count -= 16;
      }
    } else {
      const e4m3 = destination == FloatFormat.E4M3FN;
      const limit = i16x8.splat(e4m3 ? (saturate ? 0x7e : 0x7f) : (saturate ? 0x7b : 0x7c));
      while (count >= 16) {
        const low = float16ToFP8Vector(v128.load(src), source == FloatFormat.F16, e4m3, limit);
        const high = float16ToFP8Vector(v128.load(src, 16), source == FloatFormat.F16, e4m3, limit);
        v128.store(dst, i8x16.narrow_i16x8_u(low, high));
        src += 32;
        dst += 16;
        count -= 16;
      }
    }
  }
  for (let i: usize = 0; i < count; ++i) {
    store<u8>(dst + i, convertFloat16ToFP8(load<u16>(src + 2 * i), source, destination, saturate));
  }
}

@inline function halfToE5M2Word(bits: u64, saturate: bool): u32 {
  const signs: u64 = 0x8000800080008000;
  const lowBytes: u64 = 0x00ff00ff00ff00ff;
  const magnitude = bits & ~signs;
  const parity = (magnitude >> 8) & 0x0001000100010001;
  // The rounding addition may reach the lane's sign bit, but it fits in
  // sixteen bits. Restore the original signs after rounding the magnitudes.
  let rounded = ((magnitude + 0x007f007f007f007f + parity) >> 8) & lowBytes;
  if (saturate) {
    // 0x7b80 is the midpoint that rounds up to E5M2 infinity. Any
    // non-NaN magnitude at or above it rounds to exactly 0x7c.
    const overflow = (magnitude + 0x0480048004800480) & signs;
    rounded -= overflow >> 15;
  }
  const signed = rounded | ((bits & signs) >> 8);
  const nans = (magnitude + 0x03ff03ff03ff03ff) & signs;
  const nanBytes = (nans >> 15) * 0xff;
  const codes = signed ^ ((signed ^ 0x007e007e007e007e) & nanBytes);
  const pairs = (codes | (codes >> 8)) & 0x0000ffff0000ffff;
  return u32(pairs | (pairs >> 16));
}

@inline function float16ToFP8Vector(codes: v128, half: bool, e4m3: bool, limit: v128): v128 {
  const sourceBias = half ? 15 : 127;
  const destBias = e4m3 ? 7 : 15;
  const sourceFraction = half ? 10 : 7;
  const destFraction = e4m3 ? 3 : 2;
  const biasDifference = sourceBias - destBias;
  const shift = sourceFraction - destFraction;
  const magnitude = v128.and(codes, i16x8.splat(0x7fff));
  const sign = v128.and(i16x8.shr_u(codes, 8), i16x8.splat(0x80));
  const parity = v128.and(i16x8.shr_u(magnitude, shift), i16x8.splat(1));
  const roundBias = (1 << (shift - 1)) - 1;
  const biased = i16x8.add(magnitude, i16x8.add(i16x8.splat(i16(roundBias)), parity));
  const normal = i16x8.sub(i16x8.shr_u(biased, shift), i16x8.splat(i16(biasDifference << destFraction)));
  const minNormal = i16x8.splat(i16((biasDifference + 1) << sourceFraction));
  const tiny = i16x8.lt_u(magnitude, minNormal);
  const grid = i32x4.splat((151 - destBias - destFraction) << 23);
  const fraction = i16x8.narrow_i32x4_u(
    fp8Subnormal(i32x4.extend_low_i16x8_u(magnitude), half, grid),
    fp8Subnormal(i32x4.extend_high_i16x8_u(magnitude), half, grid),
  );
  const rounded = i16x8.min_u(v128.bitselect(fraction, normal, tiny), limit);
  const nan = i16x8.gt_u(magnitude, i16x8.splat(half ? 0x7c00 : 0x7f80));
  return v128.bitselect(i16x8.splat(e4m3 ? 0x7f : 0x7e), v128.or(sign, rounded), nan);
}

@inline function fp8Subnormal(magnitude: v128, half: bool, grid: v128): v128 {
  // Half subnormals can be widened as normals here. Both round to FP8 zero.
  const bits = half ? i32x4.add(i32x4.shl(magnitude, 13), i32x4.splat(0x38000000)) : i32x4.shl(magnitude, 16);
  return i32x4.sub(f32x4.add(bits, grid), grid);
}

@inline function halfToE5M2Vector(codes: v128, limit: v128): v128 {
  const magnitude = v128.and(codes, i16x8.splat(0x7fff));
  const sign = v128.and(i16x8.shr_u(codes, 8), i16x8.splat(0x80));
  const parity = v128.and(i16x8.shr_u(magnitude, 8), i16x8.splat(1));
  const biased = i16x8.add(magnitude, i16x8.add(i16x8.splat(0x7f), parity));
  const rounded = i16x8.min_u(i16x8.shr_u(biased, 8), limit);
  const nan = i16x8.gt_u(magnitude, i16x8.splat(0x7c00));
  return v128.bitselect(i16x8.splat(0x7e), v128.or(sign, rounded), nan);
}

@inline function roundSignedHalfToE5M2(codes: v128, overflow: v128): v128 {
  // Only NaNs can carry through the sign bit. Their results are replaced.
  const parity = v128.and(i16x8.shr_u(codes, 8), i16x8.splat(1));
  const biased = i16x8.add(codes, i16x8.add(i16x8.splat(0x7f), parity));
  const magnitude = v128.and(codes, i16x8.splat(0x7fff));
  const rounded = i16x8.add(i16x8.shr_u(biased, 8), i16x8.gt_s(magnitude, overflow));
  const nan = i16x8.gt_s(magnitude, i16x8.splat(0x7c00));
  return v128.bitselect(i16x8.splat(0x7e), rounded, nan);
}

@inline function roundBF16(bits: v128): v128 {
  if (isDefined(AS_SIMD_BF16_ROUND_MASK) && AS_SIMD_BF16_ROUND_MASK == 1)
    return i32x4.shr_u(roundBF16Upper(bits), 16);
  const upper = i32x4.shr_u(bits, 16);
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = floatNaNMask(bits, magnitude);
  const bias = i32x4.add(i32x4.splat(0x7fff), v128.and(upper, i32x4.splat(1)));
  const rounded = i32x4.shr_u(i32x4.add(bits, bias), 16);
  return v128.bitselect(v128.or(upper, i32x4.splat(0x40)), rounded, nan);
}

@inline function roundBF16Upper(bits: v128): v128 {
  const magnitude = v128.and(bits, i32x4.splat(0x7fffffff));
  const nan = floatNaNMask(bits, magnitude);
  const parity = v128.and(i32x4.shr_u(bits, 16), i32x4.splat(1));
  const bias = i32x4.add(i32x4.splat(0x7fff), parity);
  if (isDefined(AS_SIMD_BF16_ROUND_MASK) && AS_SIMD_BF16_ROUND_MASK == 1) {
    // In NaN lanes keep the original payload and set only the quiet bit.
    const rounded = i32x4.add(bits, v128.andnot(bias, nan));
    return v128.or(rounded, v128.and(nan, i32x4.splat(0x00400000)));
  }
  const rounded = i32x4.add(bits, bias);
  return v128.bitselect(v128.or(bits, i32x4.splat(0x00400000)), rounded, nan);
}

@inline function roundBF16Pair(bits: u64): u32 {
  if (!isDefined(AS_SIMD_BF16_ENCODE) || AS_SIMD_BF16_ENCODE == 4) {
    const magnitude = bits & 0x7fffffff7fffffff;
    const upper = bits & 0xffff0000ffff0000;
    const parity = (upper >> 16) & 0x0000000100000001;
    const low = bits & 0x0000ffff0000ffff;
    const carry = (low + 0x00007fff00007fff + parity) & 0x0001000000010000;
    // Exactly the NaN magnitudes cross the guard bit. Use it both to
    // suppress rounding and to set the quiet bit in the retained halfword.
    const nan = (magnitude + 0x007fffff007fffff) & 0x8000000080000000;
    const result = (upper + (carry & ~(nan >> 15))) | (nan >> 9);
    return u32(((result >> 16) & 0xffff) | ((result >> 32) & 0xffff0000));
  }
  const signs = bits & 0x8000000080000000;
  const magnitude = bits ^ signs;
  // Clearing the signs leaves room for either bias without crossing lanes.
  const parity = (magnitude >> 16) & 0x0000000100000001;
  const rounded = (magnitude + 0x00007fff00007fff + parity) | signs;
  const nan = (magnitude + 0x007fffff007fffff) & 0x8000000080000000;
  const nanMask = nan | (nan - (nan >> 31));
  const result = (rounded & ~nanMask) | ((bits | 0x0040000000400000) & nanMask);
  return u32(((result >> 16) & 0xffff) | ((result >> 32) & 0xffff0000));
}

@inline function loadTail(src: usize, count: usize, width: i32): u32 {
  let word: u32 = 0;
  const bytes = (i32(count) * width + 7) >> 3;
  for (let i = 0; i < bytes; ++i) word |= u32(load<u8>(src + usize(i))) << (8 * i);
  return word;
}
