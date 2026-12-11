export function quantizedPairs(dst: usize, src: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.relaxed_dot_i8x16_i7x16_s(v128.load(src), v128.load(weights)));
    dst += 16; src += 16; weights += 16;
  }
}

export function quantizedQuads(dst: usize, src: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.relaxed_dot_i8x16_i7x16_add_s(
      v128.load(src), v128.load(weights), v128.load(dst),
    ));
    dst += 16; src += 16; weights += 16;
  }
}
