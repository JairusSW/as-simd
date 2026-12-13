import { FloatFormat, decodeFloat, floatBits } from "./formats";

@inline function fp4Twice(code: u32): i32 {
  const magnitude = i32((0xc8643210 >>> ((code & 7) << 2)) & 15);
  const sign = -i32((code >> 3) & 1);
  return (magnitude ^ sign) - sign;
}

@inline function pairProducts(a: v128, b: v128): v128 {
  return i16x8.add(i16x8.extmul_low_i8x16_s(a, b), i16x8.extmul_high_i8x16_s(a, b));
}

/** FP4 E2M1 dot product with an exact integer accumulator and a single FP32 rounding. */
export function dotFP4(a: usize, b: usize, count: usize): f32 {
  let total: i64 = 0;
  if (ASC_FEATURE_SIMD) {
    const table = i8x16(0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12);
    const mask = i8x16.splat(15);
    // Each i32 lane adds at most eight products of magnitude 144 per vector.
    while (count >= 32) {
      const groups = (count >> 5) < 262144 ? count >> 5 : 262144;
      let acc = i32x4.splat(0);
      for (let i: usize = 0; i < groups; ++i) {
        const x = v128.load(a), y = v128.load(b);
        const xLo = i8x16.swizzle(table, v128.and(x, mask));
        const yLo = i8x16.swizzle(table, v128.and(y, mask));
        const xHi = i8x16.swizzle(table, i8x16.shr_u(x, 4));
        const yHi = i8x16.swizzle(table, i8x16.shr_u(y, 4));
        const sums = i16x8.add(pairProducts(xLo, yLo), pairProducts(xHi, yHi));
        acc = i32x4.add(acc, i32x4.extadd_pairwise_i16x8_s(sums));
        a += 16;
        b += 16;
      }
      total += i64(i32x4.extract_lane(acc, 0)) + i32x4.extract_lane(acc, 1)
        + i32x4.extract_lane(acc, 2) + i32x4.extract_lane(acc, 3);
      count -= groups << 5;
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
  if (format == FloatFormat.E2M1) return dotFP4(a, b, count);
  const width = floatBits(format);
  let i: usize = 0;
  let x: f32 = 0, y: f32 = 0, z: f32 = 0, w: f32 = 0;
  if (ASC_FEATURE_SIMD) {
    let acc = f32x4.splat(0);
    for (; count - i >= 4; i += 4) {
      const left = f32x4(packedLane(a, i, width, format), packedLane(a, i + 1, width, format),
        packedLane(a, i + 2, width, format), packedLane(a, i + 3, width, format));
      const right = f32x4(packedLane(b, i, width, format), packedLane(b, i + 1, width, format),
        packedLane(b, i + 2, width, format), packedLane(b, i + 3, width, format));
      acc = f32x4.add(acc, f32x4.mul(left, right));
    }
    x = f32x4.extract_lane(acc, 0);
    y = f32x4.extract_lane(acc, 1);
    z = f32x4.extract_lane(acc, 2);
    w = f32x4.extract_lane(acc, 3);
  } else {
    for (; count - i >= 4; i += 4) {
      x += packedLane(a, i, width, format) * packedLane(b, i, width, format);
      y += packedLane(a, i + 1, width, format) * packedLane(b, i + 1, width, format);
      z += packedLane(a, i + 2, width, format) * packedLane(b, i + 2, width, format);
      w += packedLane(a, i + 3, width, format) * packedLane(b, i + 3, width, format);
    }
  }
  let total = (x + y) + (z + w);
  for (; i < count; ++i) total += packedLane(a, i, width, format) * packedLane(b, i, width, format);
  return total;
}
