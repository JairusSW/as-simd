export function dilateMask(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const peak = i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2));
    v128.store(dst, i8x16.gt_u(peak, i8x16.splat(63)));
    src += 16;
    dst += 16;
  }
}

export function erodeMask(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const floor = i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2));
    v128.store(dst, i8x16.gt_u(floor, i8x16.splat(-65)));
    src += 16;
    dst += 16;
  }
}
