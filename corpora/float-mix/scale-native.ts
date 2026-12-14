@inline function vectorGain(value: v128, magnitude: bool): v128 {
  const scaled = f32x4.mul(value, f32x4.splat(2.0));
  return magnitude ? f32x4.abs(scaled) : scaled;
}

@inline function wordGain(word: u64, magnitude: bool): u64 {
  const scaled = word + 0x0080000000800000;
  return magnitude ? scaled & 0x7fffffff7fffffff : scaled;
}

@inline function scale(dst: usize, src: usize, blocks: u32, magnitude: bool): void {
  const byteLength = u64(blocks) << 4;
  const end = u64(memory.size()) << 16;
  // Staging reads ahead is valid on in-bounds spans with safe forward stores.
  if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 && u64(src) + byteLength <= end &&
      u64(dst) + byteLength <= end && (dst <= src || u64(src) + byteLength <= dst)) {
    while (blocks >= 2) {
      const first = vectorGain(v128.load(src), magnitude);
      if (isDefined(AS_SIMD_SCALE_MIXED) && AS_SIMD_SCALE_MIXED != 0) {
        const lo = load<u64>(src, 16), hi = load<u64>(src, 24);
        const window: u64 = 0x4000000040000000;
        const safe = ((lo ^ (lo << 1)) & (hi ^ (hi << 1)) & window) == window;
        v128.store(dst, first);
        if (safe) {
          store<u64>(dst, wordGain(lo, magnitude), 16);
          store<u64>(dst, wordGain(hi, magnitude), 24);
        } else {
          v128.store(dst, vectorGain(v128.load(src, 16), magnitude), 16);
        }
      } else {
        const second = vectorGain(v128.load(src, 16), magnitude);
        v128.store(dst, first);
        v128.store(dst, second, 16);
      }
      src += 32;
      dst += 32;
      blocks -= 2;
    }
  }
  while (blocks--) {
    v128.store(dst, vectorGain(v128.load(src), magnitude));
    src += 16;
    dst += 16;
  }
}

export function audioGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scale(dst, src, blocks, false);
}

export function rectifiedGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scale(dst, src, blocks, true);
}
