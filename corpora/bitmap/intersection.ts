export function intersectBitmap(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
