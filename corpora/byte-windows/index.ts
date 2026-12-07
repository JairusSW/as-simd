// Three adjacent bytes feed each output lane of the horizontal filter.
export function maximum(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
  }
}

export function minimum(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
  }
}

export function parity(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
  }
}
