@inline function blendBytes(a: v128, b: v128): v128 {
  if (isDefined(HAND) && HAND == 1)
    return i8x16.avgr_u(a, v128.not(i8x16.avgr_u(v128.not(a), v128.not(b))));
  const lo = i16x8.add(i16x8.mul(i16x8.extend_low_i8x16_u(a), i16x8.splat(3)), i16x8.extend_low_i8x16_u(b));
  const hi = i16x8.add(i16x8.mul(i16x8.extend_high_i8x16_u(a), i16x8.splat(3)), i16x8.extend_high_i8x16_u(b));
  return i8x16.narrow_i16x8_u(i16x8.shr_u(i16x8.add(lo, i16x8.splat(2)), 2),
    i16x8.shr_u(i16x8.add(hi, i16x8.splat(2)), 2));
}

@inline function blendHalfwords(a: v128, b: v128): v128 {
  if (isDefined(HAND) && HAND == 1)
    return i16x8.avgr_u(a, v128.not(i16x8.avgr_u(v128.not(a), v128.not(b))));
  const lo = i32x4.add(i32x4.mul(i32x4.extend_low_i16x8_u(a), i32x4.splat(3)), i32x4.extend_low_i16x8_u(b));
  const hi = i32x4.add(i32x4.mul(i32x4.extend_high_i16x8_u(a), i32x4.splat(3)), i32x4.extend_high_i16x8_u(b));
  return i16x8.narrow_i32x4_u(i32x4.shr_u(i32x4.add(lo, i32x4.splat(2)), 2),
    i32x4.shr_u(i32x4.add(hi, i32x4.splat(2)), 2));
}

// Planar 3:1 interpolation for image and video samples.
export function lumaBlendQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, blendBytes(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function lumaBlendQuarter16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, blendHalfwords(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
