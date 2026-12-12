export function stereoDifference(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(x), i16x8(1, -1, 1, -1, 1, -1, 1, -1)),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_s(x), i16x8(1, -1, 1, -1, 1, -1, 1, -1)),
    ));
    dst += 16;
    src += 16;
  }
}

export function pixelGradient(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(x), i16x8(64, -64, 64, -64, 64, -64, 64, -64)),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(x), i16x8(64, -64, 64, -64, 64, -64, 64, -64)),
    ));
    dst += 16;
    src += 16;
  }
}
