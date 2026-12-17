// Classify binary16 NaNs and values that round beyond finite E5M2.
export function halfRange(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const code = v128.load(src);
    const magnitude = v128.and(code, i16x8.splat(0x7fff));
    const large = i16x8.gt_u(magnitude, i16x8.splat(0x7b7f));
    const nan = i16x8.gt_u(magnitude, i16x8.splat(0x7c00));
    v128.store(dst, v128.bitselect(i16x8.splat(2), v128.and(large, i16x8.splat(1)), nan));
    src += 16;
    dst += 16;
  }
}

// Check the code-point range of four shape-checked, four-byte UTF-8 sequences.
export function supplementaryRange(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const bytes = v128.load(src);
    const high = i32x4.shl(v128.and(bytes, i32x4.splat(0x00000007)), 18);
    const mid = i32x4.shl(v128.and(bytes, i32x4.splat(0x00003f00)), 4);
    const low = i32x4.shr_u(v128.and(bytes, i32x4.splat(0x003f0000)), 10);
    const tail = i32x4.shr_u(v128.and(bytes, i32x4.splat(0x3f000000)), 24);
    const points = v128.or(v128.or(high, mid), v128.or(low, tail));
    v128.store(dst, v128.or(i32x4.lt_u(points, i32x4.splat(0x10000)),
      i32x4.gt_u(points, i32x4.splat(0x10ffff))));
    src += 16;
    dst += 16;
  }
}

// Generate the mask for offset-binary PCM samples at or above zero.
export function pcmNonnegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    v128.store(dst, i16x8.ge_u(input, i16x8.splat(i16.MIN_VALUE)));
    src += 16;
    dst += 16;
  }
}
