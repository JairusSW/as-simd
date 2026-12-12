export function lumaPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.extadd_pairwise_i8x16_u(v128.load(src)));
    dst += 16; src += 16;
  }
}

export function gradientPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.extadd_pairwise_i8x16_s(v128.load(src)));
    dst += 16; src += 16;
  }
}

export function colorPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.extadd_pairwise<u16>(v128.load(src)));
    dst += 16; src += 16;
  }
}

export function stereoPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.extadd_pairwise_i16x8_s(v128.load(src)));
    dst += 16; src += 16;
  }
}
