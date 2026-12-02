export function blend8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    const lo = i16x8.add(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_u(y));
    const hi = i16x8.add(i16x8.extend_high_i8x16_u(x), i16x8.extend_high_i8x16_u(y));
    const lower = i16x8.shr_u(i16x8.add(lo, i16x8.splat(1)), 1);
    const upper = i16x8.shr_u(i16x8.add(hi, i16x8.splat(1)), 1);
    v128.store(dst + 16 * i, i8x16.narrow_i16x8_u(lower, upper));
  }
}

export function blend16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    const lo = i32x4.add(i32x4.extend_low_i16x8_u(x), i32x4.extend_low_i16x8_u(y));
    const hi = i32x4.add(i32x4.extend_high_i16x8_u(x), i32x4.extend_high_i16x8_u(y));
    const lower = i32x4.shr_u(i32x4.add(lo, i32x4.splat(1)), 1);
    const upper = i32x4.shr_u(i32x4.add(hi, i32x4.splat(1)), 1);
    v128.store(dst + 16 * i, i16x8.narrow_i32x4_u(lower, upper));
  }
}
