// Three independent input cursors exercise a general multi-source word map.
export function xor3(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
}
