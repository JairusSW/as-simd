export function rgbaGate(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const bright = i8x16.add_sat_u(input, i8x16(16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0));
    const lifted = i8x16.max_u(bright, i8x16(40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0));
    const limit = i8x16.min_u(lifted, i8x16(-16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1));
    const cutoff = i8x16(20, -56, -126, -1, 20, -56, -126, -1, 20, -56, -126, -1, 20, -56, -126, -1);
    v128.store(dst, i8x16.lt_u(cutoff, limit));
    src += 16;
    dst += 16;
  }
}

export function pcmCeiling(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const biased = i16x8.add_sat_s(input, i16x8(2000, -3000, 700, 0, 2000, -3000, 700, 0));
    const lifted = i16x8.max_s(biased, i16x8(-12000, -16000, -18000, -8000, -12000, -16000, -18000, -8000));
    const limit = i16x8.min_s(lifted, i16x8(24000, 22000, 20000, 16000, 24000, 22000, 20000, 16000));
    v128.store(dst, i16x8.ge_s(i16x8(13000, 22000, 100, -9000, 1500, -3500, -18000, 9000), limit));
    src += 16;
    dst += 16;
  }
}
