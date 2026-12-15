@inline function safe(dst: usize, src: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + span <= limit && u64(src) + span <= limit &&
    (dst <= src || u64(src) + span <= u64(dst));
}

// Convert camera BGRA to compositing ARGB and make the alpha opaque.
export function cameraToOpaqueArgb(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HANDWRITTEN && safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const pixels = v128.load(src + pos);
      v128.store(dst + pos, i8x16.shuffle(pixels, i8x16.splat(-1),
        16, 2, 1, 0, 16, 6, 5, 4, 16, 10, 9, 8, 16, 14, 13, 12));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos),
      i8x16(2,1,0,3, 6,5,4,7, 10,9,8,11, 14,13,12,15)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(dst + pos),
      i8x16(3,0,1,2, 7,4,5,6, 11,8,9,10, 15,12,13,14)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.or(v128.load(dst + pos), i32x4.splat(0xff)));
  }
}

// Reverse the sample byte order, exchange stereo channels, and convert
// the signed PCM encoding to offset binary.
export function stereoToOffsetBinary(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HANDWRITTEN && safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const samples = i8x16.swizzle(v128.load(src + pos),
        i8x16(3,2,1,0, 7,6,5,4, 11,10,9,8, 15,14,13,12));
      v128.store(dst + pos, v128.xor(samples, i16x8.splat(-32768)));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos),
      i8x16(1,0,3,2, 5,4,7,6, 9,8,11,10, 13,12,15,14)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.xor(v128.load(dst + pos), i16x8.splat(-32768)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(dst + pos),
      i8x16(2,3,0,1, 6,7,4,5, 10,11,8,9, 14,15,12,13)));
  }
}

// Prepare an inverse-alpha preview, with a fixed opaque output channel.
export function inverseAlphaPreview(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (HANDWRITTEN && safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const alpha = i8x16.swizzle(v128.load(src + pos),
        i8x16(3,3,3,-1, 7,7,7,-1, 11,11,11,-1, 15,15,15,-1));
      v128.store(dst + pos, v128.xor(alpha, i8x16.splat(-1)));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos),
      i8x16(3,3,3,-1, 7,7,7,-1, 11,11,11,-1, 15,15,15,-1)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.xor(v128.load(dst + pos), i8x16.splat(-1)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.or(v128.load(dst + pos), i32x4.splat(0xff000000)));
  }
}
