export function xorRows(dst: usize, a: usize, b: usize, blocks: u32): i64 {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
  // Distinct weights detect restoring an input to the wrong final pointer.
  return i64(dst) * 97 + i64(a) * 19 + i64(b) * 7 + blocks;
}
