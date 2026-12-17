export function rgbaGate(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const cutoff = i8x16(-1, -68, 110, -1, -1, -68, 110, -1, -1, -68, 110, -1, -1, -68, 110, -1);
    const masked = i8x16.gt_u(v128.load(src), cutoff);
    v128.store(dst, v128.or(masked, i8x16(-1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0)));
    src += 16;
    dst += 16;
  }
}

export function pcmCeiling(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const cutoff = i16x8(11000, 32767, -600, 32767, -500, -500, -18700, 9000);
    const masked = i16x8.le_s(v128.load(src), cutoff);
    v128.store(dst, v128.and(masked, i16x8(-1, -1, -1, 0, -1, -1, -1, -1)));
    src += 16;
    dst += 16;
  }
}
