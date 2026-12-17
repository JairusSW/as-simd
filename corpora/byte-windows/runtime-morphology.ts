export function dilateRuntime3(dst: usize, src: usize, bound: i32, blocks: u32): void {
  while (blocks--) {
    if (HAND) {
      const peak = i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2));
      v128.store(dst, i8x16.gt_u(peak, i8x16.splat(<i8>bound)));
    } else {
      v128.store(dst, v128.or(v128.or(
        i8x16.gt_u(v128.load(src), i8x16.splat(<i8>bound)),
        i8x16.gt_u(v128.load(src, 1), i8x16.splat(<i8>bound))),
        i8x16.gt_u(v128.load(src, 2), i8x16.splat(<i8>bound))));
    }
    dst += 16;
    src += 16;
  }
}

export function erodeSignedRuntime5(dst: usize, src: usize, bound: i32, blocks: u32): void {
  while (blocks--) {
    if (HAND) {
      const floor = i8x16.min_s(
        i8x16.min_s(i8x16.min_s(v128.load(src), v128.load(src, 1)),
          i8x16.min_s(v128.load(src, 2), v128.load(src, 3))), v128.load(src, 4));
      v128.store(dst, i8x16.le_s(i8x16.splat(<i8>bound), floor));
    } else {
      v128.store(dst, v128.and(v128.and(
        v128.and(i8x16.le_s(i8x16.splat(<i8>bound), v128.load(src)),
          i8x16.le_s(i8x16.splat(<i8>bound), v128.load(src, 1))),
        v128.and(i8x16.le_s(i8x16.splat(<i8>bound), v128.load(src, 2)),
          i8x16.le_s(i8x16.splat(<i8>bound), v128.load(src, 3)))),
        i8x16.le_s(i8x16.splat(<i8>bound), v128.load(src, 4))));
    }
    dst += 16;
    src += 16;
  }
}

export function dilateRuntime9(dst: usize, src: usize, bound: i32, blocks: u32): void {
  while (blocks--) {
    if (HAND) {
      const left = i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)),
        i8x16.max_u(v128.load(src, 2), v128.load(src, 3)));
      const right = i8x16.max_u(i8x16.max_u(v128.load(src, 4), v128.load(src, 5)),
        i8x16.max_u(v128.load(src, 6), v128.load(src, 7)));
      const peak = i8x16.max_u(i8x16.max_u(left, right), v128.load(src, 8));
      v128.store(dst, i8x16.gt_u(peak, i8x16.splat(<i8>bound)));
    } else {
      const left = v128.or(v128.or(
        i8x16.gt_u(v128.load(src), i8x16.splat(<i8>bound)),
        i8x16.gt_u(v128.load(src, 1), i8x16.splat(<i8>bound))), v128.or(
        i8x16.gt_u(v128.load(src, 2), i8x16.splat(<i8>bound)),
        i8x16.gt_u(v128.load(src, 3), i8x16.splat(<i8>bound))));
      const right = v128.or(v128.or(
        i8x16.gt_u(v128.load(src, 4), i8x16.splat(<i8>bound)),
        i8x16.gt_u(v128.load(src, 5), i8x16.splat(<i8>bound))), v128.or(
        i8x16.gt_u(v128.load(src, 6), i8x16.splat(<i8>bound)),
        i8x16.gt_u(v128.load(src, 7), i8x16.splat(<i8>bound))));
      v128.store(dst, v128.or(v128.or(left, right),
        i8x16.gt_u(v128.load(src, 8), i8x16.splat(<i8>bound))));
    }
    dst += 16;
    src += 16;
  }
}
