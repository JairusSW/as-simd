export function luma8To10(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const samples = v128.load64_zero(src);
    const repeated = i8x16.shuffle(samples, samples,
      0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7);
    v128.store(dst, i16x8.shr_u(repeated, 6));
    src += 8;
    dst += 16;
  }
}
