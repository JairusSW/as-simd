export function pcmChannelLimits(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.ge_s(i32x4.extend_low_i16x8_s(x), i32x4(-50000, -9000, 0, 5)),
      i32x4.ge_s(i32x4.extend_high_i16x8_s(x), i32x4(7, 120, 31250, 50000))));
    dst += 16; src += 16;
  }
}

export function pixelKeys(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.narrow_i16x8_s(
      i16x8.eq(i16x8.extend_low_i8x16_u(x), i16x8(0, 1, 256, -1, 30, 80, 120, 127)),
      i16x8.eq(i16x8.extend_high_i8x16_u(x), i16x8(255, 240, 128, 511, 0, 21, 100, 5))));
    dst += 16; src += 16;
  }
}

export function signedPixelFlags(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.narrow_i16x8_s(
      i16x8.gt_u(i16x8.extend_low_i8x16_s(x), i16x8(128, 200, 255, 500, 1024, 2048, 8000, 10000)),
      i16x8.gt_u(i16x8.extend_high_i8x16_s(x), i16x8(128, 129, 511, 900, 2049, 4000, 9000, 30000))));
    dst += 16; src += 16;
  }
}
