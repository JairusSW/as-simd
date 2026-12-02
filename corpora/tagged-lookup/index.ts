@inline function lookup(indices: v128): v128 {
  const levels = i8x16(2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53);
  if (isDefined(AS_SIMD_HAND_LOOKUP)) return i8x16.relaxed_swizzle(levels, indices);
  return i8x16.swizzle(levels, indices);
}
export function taggedPalette(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, lookup(v128.and(v128.load(src), i8x16.splat(-113))));
    src += 16;
    dst += 16;
  }
}
export function positiveLevels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, lookup(i8x16.shr_s(v128.load(src), 3)));
    src += 16;
    dst += 16;
  }
}
