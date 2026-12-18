// A camera feed in BGRA converted to the compositor's opaque ARGB.
export function cameraToOpaqueArgb(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const input = v128.load(src + pos);
    let result: v128;
    if (HANDWRITTEN) {
      result = i8x16.shuffle(input, i8x16.splat(-1),
        16, 2, 1, 0, 16, 6, 5, 4, 16, 10, 9, 8, 16, 14, 13, 12);
    } else {
      const rgba = i8x16.swizzle(input,
        i8x16(2,1,0,3, 6,5,4,7, 10,9,8,11, 14,13,12,15));
      const argb = i8x16.swizzle(rgba,
        i8x16(3,0,1,2, 7,4,5,6, 11,8,9,10, 15,12,13,14));
      result = v128.or(argb, i32x4.splat(0xff));
    }
    v128.store(dst + pos, result);
  }
}

// Exchange stereo channels, reverse sample byte order, and make offset-binary PCM.
export function stereoToOffsetBinary(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const input = v128.load(src + pos);
    let result: v128;
    if (HANDWRITTEN) {
      const samples = i8x16.swizzle(input, i8x16(3,2,1,0, 7,6,5,4, 11,10,9,8, 15,14,13,12));
      result = v128.xor(samples, i16x8.splat(-32768));
    } else {
      const swapped = i8x16.swizzle(input, i8x16(1,0,3,2, 5,4,7,6, 9,8,11,10, 13,12,15,14));
      const offset = v128.xor(swapped, i16x8.splat(-32768));
      result = i8x16.swizzle(offset, i8x16(2,3,0,1, 6,7,4,5, 10,11,8,9, 14,15,12,13));
    }
    v128.store(dst + pos, result);
  }
}

// Replicate inverse alpha into the three preview channels with an opaque alpha.
export function inverseAlphaPreview(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const alpha = i8x16.swizzle(v128.load(src + pos),
      i8x16(3,3,3,-1, 7,7,7,-1, 11,11,11,-1, 15,15,15,-1));
    const preview = v128.xor(alpha, i8x16.splat(-1));
    v128.store(dst + pos, HANDWRITTEN ? preview : v128.or(preview, i32x4.splat(0xff000000)));
  }
}
