export function blend8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    v128.store(dst + 16 * i, i8x16.avgr_u(x, y));
  }
}

export function blend16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    v128.store(dst + 16 * i, i16x8.avgr_u(x, y));
  }
}
