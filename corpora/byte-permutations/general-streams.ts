// Word-local byte maps that do not belong to the three channel layouts
// previously selected by the default SIMD-free optimizer.
export function pixelThreeCycle(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 1, 2, 0, 3, 5, 6, 4, 7, 9, 10, 8, 11, 13, 14, 12, 15));
    dst += 16;
    src += 16;
  }
}

export function rotateWordBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 1, 2, 3, 4, 5, 6, 7, 0, 9, 10, 11, 12, 13, 14, 15, 8));
    dst += 16;
    src += 16;
  }
}

export function swapWordEndpoints(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 7, 1, 2, 3, 4, 5, 6, 0, 15, 9, 10, 11, 12, 13, 14, 8));
    dst += 16;
    src += 16;
  }
}
