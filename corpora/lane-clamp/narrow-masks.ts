// The same source builds the widened maps and handwritten narrow controls.
export function lumaHighlights(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i8x16.gt_u(x, i8x16.splat(-56)));
    else {
      v128.store(dst, i8x16.narrow_i16x8_s(
        i16x8.gt_s(i16x8.extend_low_i8x16_u(x), i16x8.splat(200)),
        i16x8.lt_s(i16x8.splat(200), i16x8.extend_high_i8x16_u(x)),
      ));
    }
    src += 16;
    dst += 16;
  }
}

export function pcmFloorMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i16x8.le_s(x, i16x8.splat(-24000)));
    else {
      v128.store(dst, i16x8.narrow_i32x4_s(
        i32x4.le_s(i32x4.extend_low_i16x8_s(x), i32x4.splat(-24000)),
        i32x4.le_s(i32x4.extend_high_i16x8_s(x), i32x4.splat(-24000)),
      ));
    }
    src += 16;
    dst += 16;
  }
}

export function pcmHigherMask(dst: usize, src: usize, ref: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src), y = v128.load(ref);
    if (HAND) v128.store(dst, i16x8.gt_s(x, y));
    else {
      v128.store(dst, i16x8.narrow_i32x4_s(
        i32x4.gt_s(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y)),
        i32x4.gt_s(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y)),
      ));
    }
    src += 16;
    ref += 16;
    dst += 16;
  }
}

export function colorKeyMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i8x16.eq(x, i8x16.splat(-32)));
    else {
      v128.store(dst, i8x16.narrow_i16x8_s(
        i16x8.eq(i16x8.splat(-32), i16x8.extend_low_i8x16_s(x)),
        i16x8.eq(i16x8.extend_high_i8x16_s(x), i16x8.splat(-32)),
      ));
    }
    src += 16;
    dst += 16;
  }
}
