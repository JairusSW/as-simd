// Three adjacent pixels, using indexed buffers rather than advancing pointers.
export function maximum(dst: usize, src: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const first = v128.load(src + offset);
    const second = v128.load(src + offset, 1);
    const third = v128.load(src + offset, 2);
    v128.store(dst + offset, i8x16.max_u(first, i8x16.max_u(second, third)));
  }
}

export function minimum(dst: usize, src: usize, blocks: i32): void {
  for (let i: i32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    const first = v128.load(src + offset);
    const second = v128.load(src + offset, 1);
    const third = v128.load(src + offset, 2);
    v128.store(dst + offset, i8x16.min_u(i8x16.min_u(first, third), second));
  }
}

export function parity(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
  }
}
