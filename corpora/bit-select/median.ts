// Horizontal three-pixel median filter for removing isolated bright or dark
// samples. Each output row requires two extra input pixels at its right edge.
@inline function lower(a: v128, b: v128): v128 {
  return HAND ? i8x16.min_u(a, b) : v128.xor(a, v128.and(v128.xor(a, b), i8x16.gt_u(a, b)));
}
@inline function upper(a: v128, b: v128): v128 {
  return HAND ? i8x16.max_u(a, b) : v128.xor(a, v128.and(v128.xor(a, b), i8x16.lt_u(a, b)));
}
export function medianRow(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src), b = v128.load(src, 1), c = v128.load(src, 2);
    const lo = lower(a, b), hi = upper(a, b);
    v128.store(dst, upper(lo, lower(hi, c)));
    src += 16;
    dst += 16;
  }
}
