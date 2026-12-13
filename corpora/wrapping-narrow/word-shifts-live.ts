// A widened value escapes the store through the returned lane.
export function keepWide(dst: usize, src: usize): i32 {
  const x = v128.load(src);
  const lo = i32x4.shl(i32x4.extend_low_i16x8_s(x), 3);
  const hi = i32x4.shl(i32x4.extend_high_i16x8_s(x), 3);
  const mask = i32x4.splat(65535);
  v128.store(dst, i16x8.narrow_i32x4_u(v128.and(lo, mask), v128.and(hi, mask)));
  return i32x4.extract_lane(lo, 0);
}

// A wide shift by 16 cannot become a narrow shift by zero.
export function wideCount(dst: usize, src: usize): void {
  const x = v128.load(src);
  const lo = i32x4.shl(i32x4.extend_low_i16x8_s(x), 16);
  const hi = i32x4.shl(i32x4.extend_high_i16x8_s(x), 16);
  const mask = i32x4.splat(65535);
  v128.store(dst, i16x8.narrow_i32x4_u(v128.and(lo, mask), v128.and(hi, mask)));
}
