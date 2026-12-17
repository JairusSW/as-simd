export function pcmChannelLimits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(x)), f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(y))),
      f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(x)), f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(y)))));
    dst += 16; a += 16; b += 16;
  }
}

export function pixelKeys(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(x)), f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(y))),
      f32x4.eq(f32x4.convert_i32x4_u(i32x4.extend_high_i16x8_u(x)), f32x4.convert_i32x4_u(i32x4.extend_high_i16x8_u(y)))));
    dst += 16; a += 16; b += 16;
  }
}

export function signedPixelFlags(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i16x8.narrow_i32x4_s(
      f32x4.lt(f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(x)), f32x4.convert_i32x4_u(i32x4.extend_low_i16x8_u(y))),
      f32x4.gt(f32x4.convert_i32x4_u(i32x4.extend_high_i16x8_u(y)), f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(x)))));
    dst += 16; a += 16; b += 16;
  }
}
