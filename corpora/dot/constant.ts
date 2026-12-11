export function stereoPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.relaxed_dot_i8x16_i7x16_s(
      x, i8x16(64, 63, 64, 63, 64, 63, 64, 63, 64, 63, 64, 63, 64, 63, 64, 63),
    ));
    dst += 16; src += 16;
  }
}

export function adjacentContrast(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.relaxed_dot_i8x16_i7x16_s(v128.load(src), i8x16.splat(11)));
    dst += 16; src += 16;
  }
}

export function asymmetricPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.relaxed_dot_i8x16_i7x16_s(
      v128.load(src), i8x16(0, 127, 3, 4, 0, 127, 3, 4, 5, 6, 127, 0, 5, 6, 127, 0),
    ));
    dst += 16; src += 16;
  }
}

export function accumulateFourTaps(dst: usize, src: usize, acc: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i32x4.relaxed_dot_i8x16_i7x16_add_s(
      x, i8x16(1, 3, 3, 1, 1, 3, 3, 1, 1, 3, 3, 1, 1, 3, 3, 1), v128.load(acc),
    ));
    dst += 16; src += 16; acc += 16;
  }
}

export function unsignedPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(x), i16x8(24, 39, 24, 39, 24, 39, 24, 39)),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(x), i16x8(24, 39, 24, 39, 24, 39, 24, 39)),
    ));
    dst += 16; src += 16;
  }
}
