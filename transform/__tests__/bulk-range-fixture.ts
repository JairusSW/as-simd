export function copy(dst: usize, src: usize, end: usize): usize {
  while (src < end) {
    v128.store(dst, v128.load(src));
    src += 16;
    dst += 16;
  }
  return src ^ dst;
}
export function fill(dst: usize, byte: u8, end: usize): usize {
  while (dst <= end) {
    v128.store(dst, i8x16.splat(byte));
    dst += 16;
  }
  return dst;
}
