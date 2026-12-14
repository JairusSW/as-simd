// Returning the final loaded pixel keeps a vector temporary live after the loop.
export function gradientWithLastPixel(dst: usize, src: usize, blocks: u32): u8 {
  let first = i8x16.splat(0);
  while (blocks--) {
    first = v128.load(src);
    const next = v128.load(src, 1), last = v128.load(src, 2);
    const largest = i8x16.max_u(i8x16.max_u(first, next), last);
    const smallest = i8x16.min_u(i8x16.min_u(first, next), last);
    v128.store(dst, i8x16.sub(largest, smallest));
    src += 16;
    dst += 16;
  }
  return i8x16.extract_lane_u(first, 0);
}
