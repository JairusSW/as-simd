@inline function lookup(indices: v128): v128 {
  const palette = i8x16(2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53);
  if (isDefined(AS_SIMD_HAND_LOOKUP)) return i8x16.relaxed_swizzle(palette, indices);
  return i8x16.swizzle(palette, indices);
}

// Out-of-range image levels become transparent.
export function cappedPalette(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const pixels = v128.load(src);
    const entries = v128.and(pixels, i8x16.splat(15));
    const reject = i8x16.gt_u(pixels, v128.splat<u8>(223));
    v128.store(dst, lookup(v128.or(entries, reject)));
    src += 16;
    dst += 16;
  }
}

// The opacity plane carries the zeroing tag independently of the entry.
export function opacityPalette(dst: usize, src: usize, opacity: usize, blocks: u32): void {
  while (blocks--) {
    const entries = v128.and(v128.load(src), i8x16.splat(15));
    const tags = v128.and(v128.load(opacity), i8x16.splat(-128));
    v128.store(dst, lookup(v128.xor(entries, tags)));
    src += 16;
    opacity += 16;
    dst += 16;
  }
}

// The mask replaces rejected entries with the exact zeroing index.
export function selectedPalette(dst: usize, src: usize, mask: usize, blocks: u32): void {
  while (blocks--) {
    const entries = v128.and(v128.load(src), i8x16.splat(15));
    const reject = i8x16.lt_s(v128.load(mask), i8x16.splat(0));
    v128.store(dst, lookup(v128.bitselect(i8x16.splat(-128), entries, reject)));
    src += 16;
    mask += 16;
    dst += 16;
  }
}
