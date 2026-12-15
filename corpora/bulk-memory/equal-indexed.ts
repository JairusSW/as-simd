export function pcmResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = i << 4;
    v128.store(dst + offset, i16x8.sub(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = i << 4;
    v128.store(dst + offset, v128.andnot(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function lumaBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = i << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
}
