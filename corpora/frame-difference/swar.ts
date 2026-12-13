// Residual planes for images and signed PCM samples.
export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i), y = v128.load(b + 16 * i);
    const lo = i16x8.sub(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_u(y));
    const hi = i16x8.sub(i16x8.extend_high_i8x16_u(x), i16x8.extend_high_i8x16_u(y));
    v128.store(dst + 16 * i, i8x16.narrow_i16x8_u(i16x8.abs(lo), i16x8.abs(hi)));
  }
}

export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i), y = v128.load(b + 16 * i);
    const lo = i16x8.sub(i16x8.extend_low_i8x16_s(x), i16x8.extend_low_i8x16_s(y));
    const hi = i16x8.sub(i16x8.extend_high_i8x16_s(x), i16x8.extend_high_i8x16_s(y));
    v128.store(dst + 16 * i, i8x16.narrow_i16x8_u(i16x8.abs(lo), i16x8.abs(hi)));
  }
}

export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i), y = v128.load(b + 16 * i);
    const lo = i32x4.sub(i32x4.extend_low_i16x8_u(x), i32x4.extend_low_i16x8_u(y));
    const hi = i32x4.sub(i32x4.extend_high_i16x8_u(x), i32x4.extend_high_i16x8_u(y));
    v128.store(dst + 16 * i, i16x8.narrow_i32x4_u(i32x4.abs(lo), i32x4.abs(hi)));
  }
}

export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i), y = v128.load(b + 16 * i);
    const lo = i32x4.sub(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    const hi = i32x4.sub(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y));
    v128.store(dst + 16 * i, i16x8.narrow_i32x4_u(i32x4.abs(lo), i32x4.abs(hi)));
  }
}
