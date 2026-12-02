export function blend8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    const distance = i8x16.shr_u(v128.xor(x, y), 1);
    v128.store(dst + 16 * i, i8x16.sub(v128.or(x, y), distance));
  }
}

export function blend16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    const distance = i16x8.shr_u(v128.xor(x, y), 1);
    v128.store(dst + 16 * i, i16x8.sub(v128.or(x, y), distance));
  }
}
