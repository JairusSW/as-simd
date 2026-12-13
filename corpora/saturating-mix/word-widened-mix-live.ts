export function reversedSubtraction(dst: usize, a: v128, b: v128): void {
  const lo = i16x8.sub(i16x8.extend_low_i8x16_u(a), i16x8.extend_low_i8x16_u(b));
  const hi = i16x8.sub(i16x8.extend_high_i8x16_u(b), i16x8.extend_high_i8x16_u(a));
  v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
}

export function mixedSigns(dst: usize, a: v128, b: v128): void {
  const lo = i16x8.add(i16x8.extend_low_i8x16_u(a), i16x8.extend_low_i8x16_u(b));
  const hi = i16x8.add(i16x8.extend_high_i8x16_s(a), i16x8.extend_high_i8x16_s(b));
  v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
}

export function liveWideSum(dst: usize, a: v128, b: v128): v128 {
  const lo = i16x8.add(i16x8.extend_low_i8x16_u(a), i16x8.extend_low_i8x16_u(b));
  const hi = i16x8.add(i16x8.extend_high_i8x16_u(a), i16x8.extend_high_i8x16_u(b));
  v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
  return lo;
}
