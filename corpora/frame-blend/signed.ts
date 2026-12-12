@inline function blend<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 1) {
    if (HAND == 1) {
      const sign = i8x16.splat(ROUND ? i8.MIN_VALUE : i8.MAX_VALUE);
      return v128.xor(i8x16.avgr_u(v128.xor(a, sign), v128.xor(b, sign)), sign);
    }
    if (HAND == 2) {
      const half = i8x16.shr_s(v128.xor(a, b), 1);
      return ROUND ? i8x16.sub(v128.or(a, b), half) : i8x16.add(v128.and(a, b), half);
    }
    const lo = i16x8.add(i16x8.extend_low_i8x16_s(a), i16x8.extend_low_i8x16_s(b));
    const hi = i16x8.add(i16x8.extend_high_i8x16_s(a), i16x8.extend_high_i8x16_s(b));
    const lower = i16x8.shr_s(i16x8.add(lo, i16x8.splat(i16(ROUND))), 1);
    const upper = i16x8.shr_s(i16x8.add(hi, i16x8.splat(i16(ROUND))), 1);
    return i8x16.narrow_i16x8_s(lower, upper);
  }
  if (HAND == 1) {
    const sign = i16x8.splat(ROUND ? i16.MIN_VALUE : i16.MAX_VALUE);
    return v128.xor(i16x8.avgr_u(v128.xor(a, sign), v128.xor(b, sign)), sign);
  }
  if (HAND == 2) {
    const half = i16x8.shr_s(v128.xor(a, b), 1);
    return ROUND ? i16x8.sub(v128.or(a, b), half) : i16x8.add(v128.and(a, b), half);
  }
  const lo = i32x4.add(i32x4.extend_low_i16x8_s(a), i32x4.extend_low_i16x8_s(b));
  const hi = i32x4.add(i32x4.extend_high_i16x8_s(a), i32x4.extend_high_i16x8_s(b));
  const lower = i32x4.shr_s(i32x4.add(lo, i32x4.splat(ROUND)), 1);
  const upper = i32x4.shr_s(i32x4.add(hi, i32x4.splat(ROUND)), 1);
  return i16x8.narrow_i32x4_s(lower, upper);
}

@inline function blendSamples<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    v128.store(dst + 16 * i, blend<T>(x, y));
  }
}

export function blend8(dst: usize, a: usize, b: usize, blocks: usize): void {
  blendSamples<i8>(dst, a, b, blocks);
}

export function blend16(dst: usize, a: usize, b: usize, blocks: usize): void {
  blendSamples<i16>(dst, a, b, blocks);
}
