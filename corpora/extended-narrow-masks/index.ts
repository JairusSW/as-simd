// Pack masks for separate signed PCM channel limits.
export function pcmChannelLimits(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const result = HAND ? i16x8.ge_s(x, i16x8(-16384, -9000, 0, 5, 7, 120, 31250, 32767)) :
      i16x8.narrow_i32x4_s(
        f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_low_i16x8_s(x)), f32x4(-16384, -9000, 0, 5)),
        f32x4.ge(f32x4.convert_i32x4_s(i32x4.extend_high_i16x8_s(x)), f32x4(7, 120, 31250, 32767)));
    v128.store(dst, result);
    dst += 16; src += 16;
  }
}

// A key wider than a byte can never match a pixel channel.
export function pixelKeys(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const result = HAND ? v128.and(i8x16.eq(x, i8x16(0, 1, 0, 0, 30, 80, 120, 127, -1, -16, -128, 0, 0, 21, 100, 5)),
      i8x16(-1, -1, 0, 0, -1, -1, -1, -1, -1, -1, -1, 0, -1, -1, -1, -1)) :
      i8x16.narrow_i16x8_s(
        i16x8.eq(i16x8.extend_low_i8x16_u(x), i16x8(0, 1, 256, -1, 30, 80, 120, 127)),
        i16x8.eq(i16x8.extend_high_i8x16_u(x), i16x8(255, 240, 128, 511, 0, 21, 100, 5)));
    v128.store(dst, result);
    dst += 16; src += 16;
  }
}

// A wide unsigned comparison against a cutoff in the sign-extension gap.
export function signedPixelFlags(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const result = HAND ? i8x16.lt_s(x, i8x16.splat(0)) : i8x16.narrow_i16x8_s(
      i16x8.gt_u(i16x8.extend_low_i8x16_s(x), i16x8(128, 200, 255, 500, 1024, 2048, 8000, 10000)),
      i16x8.gt_u(i16x8.extend_high_i8x16_s(x), i16x8(128, 129, 511, 900, 2049, 4000, 9000, 30000)));
    v128.store(dst, result);
    dst += 16; src += 16;
  }
}

// Compare signed PCM adjustments with unsigned reference levels.
export function pcmMixedGate(dst: usize, src: usize, ref: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src), y = v128.load(ref);
    if (HAND) {
      v128.store(dst, v128.or(i16x8.lt_s(x, y), i16x8.shr_s(y, 15)));
    } else {
      v128.store(dst, i16x8.narrow_i32x4_s(
        i32x4.lt_s(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_u(y)),
        i32x4.lt_s(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_u(y))));
    }
    dst += 16; src += 16; ref += 16;
  }
}

// Treat negative signed flags as large unsigned values after widening.
export function lumaMixedGate(dst: usize, src: usize, ref: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src), y = v128.load(ref);
    if (HAND) {
      v128.store(dst, v128.or(i8x16.gt_u(x, y), i8x16.shr_s(x, 7)));
    } else {
      v128.store(dst, i8x16.narrow_i16x8_s(
        i16x8.gt_u(i16x8.extend_low_i8x16_s(x), i16x8.extend_low_i8x16_u(y)),
        i16x8.gt_u(i16x8.extend_high_i8x16_s(x), i16x8.extend_high_i8x16_u(y))));
    }
    dst += 16; src += 16; ref += 16;
  }
}
