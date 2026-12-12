export function stereoSum(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const gain = i16x8.splat(1);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(x), gain),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_s(x), gain),
    ));
    src += 16;
    dst += 16;
  }
}

export function stereoMidSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const weights = i16x8(1, 1, 1, -1, 1, 1, 1, -1);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(x), weights),
      i32x4.dot_i16x8_s(weights, i16x8.extend_high_i8x16_s(x)),
    ));
    src += 16;
    dst += 16;
  }
}

export function interpolateLuma(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const weights = i16x8(48, 16, 48, 16, 48, 16, 48, 16);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(x), weights),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(x), weights),
    ));
    src += 16;
    dst += 16;
  }
}
