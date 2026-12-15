import { FloatFormat, decodeFloat, floatBits, loadFourCodes, widenHalf } from "./formats";
import { fp4ProductTable, lookupFloatBits, smallFloatTable } from "./tables";
import {
  loadEightCompactCodes, loadFourFloats, loadFourFP4, prepareCompactCodes, widenCompactCodes, widenPreparedCompact,
} from "./vector";

@inline function fp4Twice(code: u32): i32 {
  const magnitude = i32((0xc8643210 >>> ((code & 7) << 2)) & 15);
  const sign = -i32((code >> 3) & 1);
  return (magnitude ^ sign) - sign;
}

@inline function pairProducts(a: v128, b: v128): v128 {
  return i16x8.add(i16x8.extmul_low_i8x16_s(a, b), i16x8.extmul_high_i8x16_s(a, b));
}

@inline function fp4LaneSums(x: v128, y: v128, table: v128, mask: v128): v128 {
  const xLo = i8x16.swizzle(table, v128.and(x, mask));
  const yLo = i8x16.swizzle(table, v128.and(y, mask));
  const xHi = i8x16.swizzle(table, i8x16.shr_u(x, 4));
  const yHi = i8x16.swizzle(table, i8x16.shr_u(y, 4));
  return i16x8.add(pairProducts(xLo, yLo), pairProducts(xHi, yHi));
}

@inline function accumulateByteProducts(a: v128, b: v128, acc: v128): v128 {
  if (isDefined(AS_SIMD_FP4_RELAXED) && AS_SIMD_FP4_RELAXED == 1)
    return i32x4.relaxed_dot_i8x16_i7x16_add_s(a, b, acc);
  const lo = i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(a), i16x8.extend_low_i8x16_s(b));
  const hi = i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_s(a), i16x8.extend_high_i8x16_s(b));
  const pairs = i16x8.narrow_i32x4_s(lo, hi);
  return i32x4.add(i32x4.extadd_pairwise_i16x8_s(pairs), acc);
}

@inline function accumulateFP4(a: usize, b: usize, acc: v128): v128 {
  const table = i8x16(0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12);
  const mask = i8x16.splat(15);
  const x = v128.load(a), y = v128.load(b);
  if (ASC_FEATURE_RELAXED_SIMD && isDefined(AS_SIMD_FP4_RELAXED) && AS_SIMD_FP4_RELAXED != 0) {
    // Move each right-hand sign to the corresponding left nibble. The
    // right product operand is then 0..12 in every lane, and neither the
    // signedness choice nor pairwise saturation can change the result.
    const magnitude = i8x16(0, 1, 2, 3, 4, 6, 8, 12, 0, 1, 2, 3, 4, 6, 8, 12);
    const signed = v128.xor(x, v128.and(y, i8x16.splat(<i8>0x88)));
    const xLo = i8x16.swizzle(table, v128.and(signed, mask));
    const yLo = i8x16.swizzle(magnitude, v128.and(y, mask));
    const xHi = i8x16.swizzle(table, i8x16.shr_u(signed, 4));
    const yHi = i8x16.swizzle(magnitude, i8x16.shr_u(y, 4));
    return accumulateByteProducts(xHi, yHi, accumulateByteProducts(xLo, yLo, acc));
  }
  return i32x4.add(acc, i32x4.extadd_pairwise_i16x8_s(fp4LaneSums(x, y, table, mask)));
}

@inline function sumFP4Lanes(acc: v128): i64 {
  return i64(i32x4.extract_lane(acc, 0)) + i32x4.extract_lane(acc, 1)
    + i32x4.extract_lane(acc, 2) + i32x4.extract_lane(acc, 3);
}

@inline function fp4LookupFour(codes: u32, table: usize): i32 {
  return load<i16>(table + ((codes & 255) << 1))
    + load<i16>(table + (((codes >> 8) & 255) << 1))
    + load<i16>(table + (((codes >> 16) & 255) << 1))
    + load<i16>(table + ((codes >> 24) << 1));
}

@inline function fp4WordDot(x: u32, y: u32, table: usize): i32 {
  const lo = (x & 0x0f0f0f0f) | ((y << 4) & 0xf0f0f0f0);
  const hi = ((x >> 4) & 0x0f0f0f0f) | (y & 0xf0f0f0f0);
  return fp4LookupFour(lo, table) + fp4LookupFour(hi, table);
}

@inline export function dotFP4BlockQuarterUnits(a: usize, b: usize): i32 {
  if (ASC_FEATURE_SIMD) {
    const lanes = accumulateFP4(a, b, i32x4.splat(0));
    return i32x4.extract_lane(lanes, 0) + i32x4.extract_lane(lanes, 1)
      + i32x4.extract_lane(lanes, 2) + i32x4.extract_lane(lanes, 3);
  }
  const table = fp4ProductTable();
  return fp4WordDot(load<u32>(a), load<u32>(b), table)
    + fp4WordDot(load<u32>(a, 4), load<u32>(b, 4), table)
    + fp4WordDot(load<u32>(a, 8), load<u32>(b, 8), table)
    + fp4WordDot(load<u32>(a, 12), load<u32>(b, 12), table);
}

/** Return the exact sums of two adjacent blocks in the low two lanes. */
@inline export function dotFP4BlockPairQuarterUnits(a: usize, b: usize, zip: bool): v128 {
  const left = accumulateFP4(a, b, i32x4.splat(0));
  const right = accumulateFP4(a + 16, b + 16, i32x4.splat(0));
  if (zip) {
    // ZIP1 and ZIP2 interleave each pair of blocks. A contiguous shift
    // moves lanes 2 and 3 down so the low two lanes can finish the sums.
    const pairs = i32x4.add(
      i32x4.shuffle(left, right, 0, 4, 1, 5),
      i32x4.shuffle(left, right, 2, 6, 3, 7),
    );
    return i32x4.add(pairs, i32x4.shuffle(pairs, i32x4.splat(0), 2, 3, 4, 5));
  }
  const pairs = i32x4.add(
    i32x4.shuffle(left, right, 0, 4, 2, 6),
    i32x4.shuffle(left, right, 1, 5, 3, 7),
  );
  return i32x4.add(pairs, i32x4.shuffle(pairs, pairs, 2, 3, 0, 1));
}

@inline export function dotFP4Block(a: usize, b: usize): f32 {
  return f32(dotFP4BlockQuarterUnits(a, b)) * 0.25;
}

/** FP4 E2M1 dot product with an exact integer accumulator and a single FP32 rounding. */
export function dotFP4(a: usize, b: usize, count: usize): f32 {
  let total: i64 = 0;
  if (ASC_FEATURE_SIMD) {
    if (isDefined(AS_SIMD_FP4_BATCH) && AS_SIMD_FP4_BATCH != 0 &&
        !(ASC_FEATURE_RELAXED_SIMD && isDefined(AS_SIMD_FP4_RELAXED) && AS_SIMD_FP4_RELAXED != 0)) {
      const table = i8x16(0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12);
      const mask = i8x16.splat(15);
      while (count >= 1024) {
        // 32 vectors contribute at most 32 * 4 * 144 = 18432 per i16 lane.
        // Each i32 lane receives at most 8192 * 2 * 18432 per batch.
        const batches = min<usize>(count >> 10, 8192);
        let wide = i32x4.splat(0);
        for (let batch: usize = 0; batch < batches; ++batch) {
          let lo = i16x8.splat(0), hi = i16x8.splat(0);
          for (let i = 0; i < 16; ++i) {
            lo = i16x8.add(lo, fp4LaneSums(v128.load(a), v128.load(b), table, mask));
            const next = fp4LaneSums(v128.load(a, 16), v128.load(b, 16), table, mask);
            if (AS_SIMD_FP4_BATCH == 2) hi = i16x8.add(hi, next);
            else lo = i16x8.add(lo, next);
            a += 32;
            b += 32;
          }
          const sums = AS_SIMD_FP4_BATCH == 2 ? i16x8.add(lo, hi) : lo;
          wide = i32x4.add(wide, i32x4.extadd_pairwise_i16x8_s(sums));
        }
        total += sumFP4Lanes(wide);
        count -= batches << 10;
      }
    }
    // Each i32 lane adds at most eight products of magnitude 144 per vector.
    while (count >= 32) {
      const groups = (count >> 5) < 262144 ? count >> 5 : 262144;
      let acc = i32x4.splat(0);
      for (let i: usize = 0; i < groups; ++i) {
        acc = accumulateFP4(a, b, acc);
        a += 16;
        b += 16;
      }
      total += sumFP4Lanes(acc);
      count -= groups << 5;
    }
  } else {
    const table = fp4ProductTable();
    while (count >= 16) {
      // Each small accumulator receives at most eight products per group.
      const groups = min<usize>(count >> 4, 262144);
      let lo = 0, hi = 0;
      for (let i: usize = 0; i < groups; ++i) {
        lo += fp4WordDot(load<u32>(a), load<u32>(b), table);
        hi += fp4WordDot(load<u32>(a, 4), load<u32>(b, 4), table);
        a += 8;
        b += 8;
      }
      total += i64(lo + hi);
      count -= groups << 4;
    }
  }
  while (count >= 2) {
    const x = u32(load<u8>(a)), y = u32(load<u8>(b));
    total += fp4Twice(x) * fp4Twice(y) + fp4Twice(x >> 4) * fp4Twice(y >> 4);
    ++a;
    ++b;
    count -= 2;
  }
  if (count != 0) total += fp4Twice(load<u8>(a)) * fp4Twice(load<u8>(b));
  return f32(total) * 0.25;
}

@inline function packedLane(ptr: usize, index: usize, width: i32, format: FloatFormat): f32 {
  if (width == 16) return decodeFloat(load<u16>(ptr + 2 * index), format);
  if (width == 8) return decodeFloat(load<u8>(ptr + index), format);
  const bits = i32(index & 3) * width;
  const address = ptr + (index >> 2) * usize(width >> 1) + usize(bits >> 3);
  const shift = bits & 7;
  const word = shift + width > 8 ? u32(load<u16>(address)) : u32(load<u8>(address));
  return decodeFloat(u16((word >> shift) & ((1 << width) - 1)), format);
}

/** Dot product of packed values, accumulated in FP32. */
export function dotPacked(a: usize, b: usize, count: usize, format: FloatFormat): f32 {
  switch (format) {
    case FloatFormat.E2M1: return dotFP4(a, b, count);
    case FloatFormat.E2M3: return dotSameFormat(a, b, count, FloatFormat.E2M3);
    case FloatFormat.E3M2: return dotSameFormat(a, b, count, FloatFormat.E3M2);
    case FloatFormat.E4M3FN: return dotSameFormat(a, b, count, FloatFormat.E4M3FN);
    case FloatFormat.E5M2: return dotSameFormat(a, b, count, FloatFormat.E5M2);
    case FloatFormat.F16: return dotSameFormat(a, b, count, FloatFormat.F16);
    case FloatFormat.BF16: return dotSameFormat(a, b, count, FloatFormat.BF16);
    default: unreachable();
  }
  return 0;
}

@inline export function dotTable(format: FloatFormat): usize {
  if (ASC_FEATURE_SIMD) return 0;
  const width = floatBits(format);
  return width == 6 || width == 8 ? smallFloatTable(format) : 0;
}

@inline function dotSameFormat(a: usize, b: usize, count: usize, format: FloatFormat): f32 {
  const table = dotTable(format);
  return dotFormats(a, b, count, format, format, table, table);
}

@inline function dotLane(code: u16, format: FloatFormat, width: i32, table: usize): f32 {
  if (width == 6 || width == 8) return reinterpret<f32>(lookupFloatBits(code, width, table));
  if (format == FloatFormat.BF16) return reinterpret<f32>(u32(code) << 16);
  if (format == FloatFormat.F16) return widenHalf(code, false);
  return decodeFloat(code, format);
}

@inline export function dotFormats(
  a: usize, b: usize, count: usize, aFormat: FloatFormat, bFormat: FloatFormat, aTable: usize, bTable: usize,
): f32 {
  const aWidth = floatBits(aFormat), bWidth = floatBits(bFormat);
  const aBytes = usize(aWidth >> 1), bBytes = usize(bWidth >> 1);
  let left = a, right = b;
  let i: usize = 0;
  let x: f32 = 0, y: f32 = 0, z: f32 = 0, w: f32 = 0;
  if (ASC_FEATURE_SIMD) {
    let acc = f32x4.splat(0);
    if (!ASC_FEATURE_THREADS && aWidth <= 8 && bWidth <= 8) {
      const prepare = isDefined(AS_SIMD_COMPACT_PREPARED) ? AS_SIMD_COMPACT_PREPARED != 0 : true;
      for (; count - i >= 8; i += 8) {
        const lhs = loadEightCompactCodes(left, aWidth);
        const rhs = loadEightCompactCodes(right, bWidth);
        const aBits = prepare ? prepareCompactCodes(lhs, aFormat, false) : lhs;
        const bBits = prepare ? prepareCompactCodes(rhs, bFormat, false) : rhs;
        const lo0 = prepare ? widenPreparedCompact(aBits, false, aFormat, false) :
          widenCompactCodes(i32x4.extend_low_i16x8_u(lhs), aFormat);
        const lo1 = prepare ? widenPreparedCompact(bBits, false, bFormat, false) :
          widenCompactCodes(i32x4.extend_low_i16x8_u(rhs), bFormat);
        acc = f32x4.add(acc, f32x4.mul(lo0, lo1));
        const hi0 = prepare ? widenPreparedCompact(aBits, true, aFormat, false) :
          widenCompactCodes(i32x4.extend_high_i16x8_u(lhs), aFormat);
        const hi1 = prepare ? widenPreparedCompact(bBits, true, bFormat, false) :
          widenCompactCodes(i32x4.extend_high_i16x8_u(rhs), bFormat);
        acc = f32x4.add(acc, f32x4.mul(hi0, hi1));
        left += 2 * aBytes;
        right += 2 * bBytes;
      }
    }
    for (; count - i >= 4; i += 4) {
      const x = aFormat == FloatFormat.E2M1 ? loadFourFP4(left) : loadFourFloats(left, aFormat);
      const y = bFormat == FloatFormat.E2M1 ? loadFourFP4(right) : loadFourFloats(right, bFormat);
      acc = f32x4.add(acc, f32x4.mul(x, y));
      left += aBytes;
      right += bBytes;
    }
    x = f32x4.extract_lane(acc, 0);
    y = f32x4.extract_lane(acc, 1);
    z = f32x4.extract_lane(acc, 2);
    w = f32x4.extract_lane(acc, 3);
  } else {
    for (; count - i >= 4; i += 4) {
      const lo = loadFourCodes(left, aWidth), hi = loadFourCodes(right, bWidth);
      // Decoding ignores bits above the format width, including later lanes.
      x += dotLane(u16(lo), aFormat, aWidth, aTable) * dotLane(u16(hi), bFormat, bWidth, bTable);
      y += dotLane(u16(lo >> aWidth), aFormat, aWidth, aTable) *
        dotLane(u16(hi >> bWidth), bFormat, bWidth, bTable);
      z += dotLane(u16(lo >> (2 * aWidth)), aFormat, aWidth, aTable) *
        dotLane(u16(hi >> (2 * bWidth)), bFormat, bWidth, bTable);
      w += dotLane(u16(lo >> (3 * aWidth)), aFormat, aWidth, aTable) *
        dotLane(u16(hi >> (3 * bWidth)), bFormat, bWidth, bTable);
      left += aBytes;
      right += bBytes;
    }
  }
  let total = (x + y) + (z + w);
  for (; i < count; ++i) total += packedLane(a, i, aWidth, aFormat) * packedLane(b, i, bWidth, bFormat);
  return total;
}
