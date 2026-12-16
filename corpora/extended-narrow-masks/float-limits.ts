export function pcmChannelLimits(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(x)), f32x4(-50000.5, -9000.25, -0.0, 5.5)),
      f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(x)), f32x4(7.25, 120.001, 31250.0, 50000.5))));
    dst += 16; src += 16;
  }
}

export function pixelKeys(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(x)), f32x4(0.0, 128.5, 70000.0, 4095.0)),
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_high_i16x8_u(x)), f32x4(65535.0, -1.0, 127.25, 120.0))));
    dst += 16; src += 16;
  }
}

export function signedPixelFlags(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.lt(f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(x)), f32x4.splat(-1.5)),
      f32x4.lt(f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(x)), f32x4.splat(-1.5))));
    dst += 16; src += 16;
  }
}
