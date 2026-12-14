// HAND selects direct thresholds with the same output masks.
export function highlightMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i8x16.gt_u(v128.load(src), i8x16.splat(-80)));
    else v128.store(dst, i8x16.gt_u(
      i8x16.add_sat_u(i8x16.add_sat_u(v128.load(src), i8x16.splat(8)), i8x16.splat(16)),
      i8x16.splat(<i8>200),
    ));
    src += 16;
    dst += 16;
  }
}

export function shadowMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i8x16.ge_u(i8x16.splat(64), v128.load(src)));
    else v128.store(dst, i8x16.ge_u(i8x16.splat(32), i8x16.sub_sat_u(v128.load(src), i8x16.splat(32))));
    src += 16;
    dst += 16;
  }
}

export function pcmGate(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i16x8.ge_s(v128.load(src), i16x8.splat(24000)));
    else v128.store(dst, i16x8.ge_s(i16x8.add_sat_s(i16x8.splat(7000), v128.load(src)), i16x8.splat(31000)));
    src += 16;
    dst += 16;
  }
}

export function pcmFloor(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i16x8.lt_s(v128.load(src), i16x8.splat(-25000)));
    else v128.store(dst, i16x8.lt_s(i16x8.sub_sat_s(v128.load(src), i16x8.splat(7000)), i16x8.splat(-32000)));
    src += 16;
    dst += 16;
  }
}
