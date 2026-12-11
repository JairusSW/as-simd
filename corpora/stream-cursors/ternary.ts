export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function maskedDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function bitmapClear(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(dst), v128.or(v128.load(a), v128.load(b))));
    dst += 16;
    a += 16;
    b += 16;
  }
}
