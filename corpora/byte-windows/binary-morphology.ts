export function dilateMask(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(
      v128.or(i8x16.gt_u(v128.load(src), i8x16.splat(63)), i8x16.gt_u(v128.load(src, 1), i8x16.splat(63))),
      i8x16.gt_u(v128.load(src, 2), i8x16.splat(63))));
    src += 16;
    dst += 16;
  }
}

export function erodeMask(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(
      v128.and(i8x16.gt_u(v128.load(src), i8x16.splat(-65)), i8x16.gt_u(v128.load(src, 1), i8x16.splat(-65))),
      i8x16.gt_u(v128.load(src, 2), i8x16.splat(-65))));
    src += 16;
    dst += 16;
  }
}
