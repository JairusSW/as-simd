export function stereoMid(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(HALFWORD_BIAS) && HALFWORD_BIAS) {
      v128.store(dst, i32x4.add(i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(16384)), i32x4.splat(16384)));
    } else v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(16384)));
    dst += 16;
    src += 16;
  }
}

export function stereoSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(HALFWORD_BIAS) && HALFWORD_BIAS) {
      v128.store(dst, i32x4.sub(
        i32x4.dot_i16x8_s(i16x8(8192, -8192, 8192, -8192, 8192, -8192, 8192, -8192), v128.load(src)),
        i32x4.splat(-1073741824),
      ));
    } else v128.store(dst, i32x4.dot_i16x8_s(i16x8(8192, -8192, 8192, -8192, 8192, -8192, 8192, -8192), v128.load(src)));
    dst += 16;
    src += 16;
  }
}

export function colorMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(HALFWORD_BIAS) && HALFWORD_BIAS) {
      v128.store(dst, i32x4.add(
        i32x4.dot_i16x8_s(v128.load(src), i16x8(4899, 9617, 4899, 9617, 4899, 9617, 4899, 9617)),
        i32x4.splat(-1073741824),
      ));
    } else v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8(4899, 9617, 4899, 9617, 4899, 9617, 4899, 9617)));
    dst += 16;
    src += 16;
  }
}

export function fullNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(HALFWORD_BIAS) && HALFWORD_BIAS) {
      v128.store(dst, i32x4.add(i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(-32768)), i32x4.splat(2147483647)));
    } else v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(-32768)));
    dst += 16;
    src += 16;
  }
}
