export function copy(dst: usize, src: usize, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst, v128.load(src));
    src += 16;
    dst += 16;
  }
  return dst;
}
export function clear(dst: usize, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst, i8x16.splat(0));
    dst += 16;
  }
  return dst;
}
export function fill(dst: usize, value: u8, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst, i8x16.splat(value));
    dst += 16;
  }
  return dst;
}
