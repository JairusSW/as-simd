// Packed 16-, 32-, and 64-bit fields in a byte buffer. Counted and indexed
// loops deliberately use the ordinary AssemblyScript shuffle intrinsics.
export function swap16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14));
    src += 16;
    dst += 16;
  }
}

export function swap32(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(dst + offset, i8x16.shuffle(x, x, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12));
  }
}

export function swap64(dst: usize, src: usize, unused: usize, blocks: u32): usize {
  const firstDst = dst;
  const firstSrc = src;
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8));
    src += 16;
    dst += 16;
  }
  return (dst - firstDst) ^ ((src - firstSrc) << 1) ^ blocks;
}

export function swapFromTwoInputs(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const y = v128.load(other);
    v128.store(dst, i8x16.shuffle(x, y, 7, 6, 5, 4, 3, 2, 1, 0, 31, 30, 29, 28, 27, 26, 25, 24));
    src += 16;
    other += 16;
    dst += 16;
  }
}
