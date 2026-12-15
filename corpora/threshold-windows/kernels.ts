export function brightEdges(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const window = i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2));
    v128.store(dst, i8x16.gt_u(window, i8x16.splat(82)));
    dst += 16;
    src += 16;
  }
}

export function shadowMask(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const window = i8x16.min_u(i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), i8x16.min_u(v128.load(src, 2), v128.load(src, 3))), v128.load(src, 4));
    v128.store(dst, i8x16.le_u(window, i8x16.splat(-56)));
    dst += 16;
    src += 16;
  }
}

export function signedSignal(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const window = i8x16.max_s(i8x16.max_s(v128.load(src, 3), v128.load(src, 2)), i8x16.max_s(v128.load(src), v128.load(src, 1)));
    v128.store(dst, i8x16.ge_s(window, i8x16.splat(-17)));
    dst += 16;
    src += 16;
  }
}

export function lowResidual(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const window = i8x16.min_s(i8x16.min_s(i8x16.min_s(v128.load(src), v128.load(src, 1)), i8x16.min_s(v128.load(src, 2), v128.load(src, 3))), v128.load(src, 4));
    v128.store(dst, i8x16.lt_s(window, i8x16.splat(31)));
    dst += 16;
    src += 16;
  }
}
