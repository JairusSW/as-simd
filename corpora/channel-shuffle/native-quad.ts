export function extractRed(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    const lo = i8x16.shuffle(v128.load(src), v128.load(src, 16), 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30);
    const hi = i8x16.shuffle(v128.load(src, 32), v128.load(src, 48), 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30);
    v128.store(dst, i8x16.shuffle(lo, hi, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}

export function extractAlpha(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    const lo = i8x16.shuffle(v128.load(src), v128.load(src, 16), 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31);
    const hi = i8x16.shuffle(v128.load(src, 32), v128.load(src, 48), 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31);
    v128.store(dst, i8x16.shuffle(lo, hi, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}
