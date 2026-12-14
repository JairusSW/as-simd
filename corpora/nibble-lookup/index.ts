export function hexDigits(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.swizzle(
      i8x16(48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 99, 100, 101, 102),
      v128.and(v128.load(src), i8x16.splat(15)),
    ));
    dst += 16;
    src += 16;
  }
}

// Candidate sequence width by high nibble. Validation checks the exact lead byte.
export function utf8Widths(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.swizzle(
      i8x16(1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 2, 2, 3, 4),
      i8x16.shr_u(v128.load(src), 4),
    ));
    dst += 16;
    src += 16;
  }
}

export function nibblePopcounts(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.swizzle(
      i8x16(0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4),
      v128.and(v128.load(src), i8x16.splat(15)),
    ));
    dst += 16;
    src += 16;
  }
}

export function paletteIndices(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.swizzle(
      i8x16(2, -3, 5, -7, 11, -13, 17, -19, 23, -29, 31, -37, 41, -43, 47, -53),
      v128.load(src),
    ));
    dst += 16;
    src += 16;
  }
}
