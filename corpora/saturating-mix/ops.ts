// The wide intermediates hold the exact sum or difference. Narrowing clamps
// it to the sample format at the end of each half-vector.
@inline
export function mix<T, Subtract>(x: v128, y: v128): v128 {
  if (HAND) {
    if (isBoolean<Subtract>()) return v128.sub_sat<T>(x, y);
    return v128.add_sat<T>(x, y);
  }
  const xl = v128.extend_low<T>(x);
  const yl = v128.extend_low<T>(y);
  const xh = v128.extend_high<T>(x);
  const yh = v128.extend_high<T>(y);
  if (sizeof<T>() == 1) {
    const lo = isBoolean<Subtract>() ? i16x8.sub(xl, yl) : i16x8.add(xl, yl);
    const hi = isBoolean<Subtract>() ? i16x8.sub(xh, yh) : i16x8.add(xh, yh);
    return isSigned<T>() ? i8x16.narrow_i16x8_s(lo, hi) : i8x16.narrow_i16x8_u(lo, hi);
  }
  const lo = isBoolean<Subtract>() ? i32x4.sub(xl, yl) : i32x4.add(xl, yl);
  const hi = isBoolean<Subtract>() ? i32x4.sub(xh, yh) : i32x4.add(xh, yh);
  return isSigned<T>() ? i16x8.narrow_i32x4_s(lo, hi) : i16x8.narrow_i32x4_u(lo, hi);
}
