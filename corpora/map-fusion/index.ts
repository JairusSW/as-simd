@inline function canFuse(dst: usize, src: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + span <= limit && u64(src) + span <= limit &&
    (dst <= src || u64(src) + span <= u64(dst));
}

export function pcmLimit(dst: usize, src: usize, blocks: u32): void {
  const gain = i16x8.splat(4096), cap = i16x8.splat(24000);
  if (HANDWRITTEN && canFuse(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const offset = usize(i) << 4;
      const adjusted = i16x8.add_sat_s(v128.load(src + offset), gain);
      v128.store(dst + offset, i16x8.min_s(adjusted, cap));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(src + offset), gain));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), cap));
  }
}

export function lumaThreshold(dst: usize, src: usize, blocks: u32): void {
  const bias = i8x16.splat(32), threshold = i8x16.splat(120);
  if (HANDWRITTEN && canFuse(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const offset = usize(i) << 4;
      const adjusted = i8x16.add_sat_u(v128.load(src + offset), bias);
      v128.store(dst + offset, i8x16.gt_u(adjusted, threshold));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(src + offset), bias));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.gt_u(v128.load(dst + offset), threshold));
  }
}

export function floatGainBias(dst: usize, src: usize, blocks: u32): void {
  const gain = f32x4.splat(0.75), bias = f32x4.splat(0.25);
  if (HANDWRITTEN && canFuse(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const offset = usize(i) << 4;
      const adjusted = f32x4.mul(v128.load(src + offset), gain);
      v128.store(dst + offset, f32x4.add(adjusted, bias));
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, f32x4.mul(v128.load(src + offset), gain));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, f32x4.add(v128.load(dst + offset), bias));
  }
}
