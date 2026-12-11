@inline function fits(dst: usize, a: usize, b: usize, span: u64): bool {
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + span <= limit &&
    u64(a) + span <= limit && u64(b) + span <= limit;
}

@inline function safeInput(dst: usize, src: usize, span: u64): bool {
  return dst <= src || u64(src) + span <= u64(dst);
}

@inline function pcmMix(a: v128, b: v128): v128 { return i16x8.add_sat_s(a, b); }
@inline function pcmGain(value: v128): v128 { return i16x8.shr_s(value, 1); }
@inline function pcmCeiling(value: v128): v128 { return i16x8.min_s(value, i16x8.splat(11000)); }
@inline function pcmFloor(value: v128): v128 { return i16x8.max_s(value, i16x8.splat(-11000)); }
@inline function lumaGain(value: v128): v128 { return i8x16.add_sat_u(value, i8x16.splat(24)); }
@inline function lumaBlend(a: v128, b: v128): v128 { return i8x16.avgr_u(a, b); }
@inline function lumaMask(value: v128): v128 { return i8x16.gt_u(value, i8x16.splat(121)); }
@inline function floatBlend(a: v128, b: v128): v128 {
  return f32x4.add(f32x4.mul(a, f32x4.splat(0.75)), f32x4.mul(b, f32x4.splat(0.25)));
}
@inline function floatBias(value: v128): v128 { return f32x4.add(value, f32x4.splat(0.125)); }
@inline function floatFloor(value: v128): v128 { return f32x4.max(value, f32x4.splat(0)); }
@inline function floatCeiling(value: v128): v128 { return f32x4.min(value, f32x4.splat(1)); }

@inline function filter(a: v128, b: v128, pipeline: i32): v128 {
  if (pipeline == 0) return pcmFloor(pcmCeiling(pcmGain(pcmMix(a, b))));
  if (pipeline == 1) return lumaMask(lumaBlend(lumaGain(a), b));
  return floatCeiling(floatFloor(floatBias(floatBlend(a, b))));
}

@inline function handwritten(dst: usize, a: usize, b: usize, blocks: u32, pipeline: i32): bool {
  const span = u64(blocks) << 4;
  if (!fits(dst, a, b, span) || !safeInput(dst, a, span) ||
      (pipeline == 1 ? u64(dst) + span > u64(b) && u64(b) + span > u64(dst) : !safeInput(dst, b, span)))
    return false;
  if (HANDWRITTEN == 4) {
    while (blocks >= 4) {
      v128.store(dst, filter(v128.load(a), v128.load(b), pipeline));
      v128.store(dst, filter(v128.load(a, 16), v128.load(b, 16), pipeline), 16);
      v128.store(dst, filter(v128.load(a, 32), v128.load(b, 32), pipeline), 32);
      v128.store(dst, filter(v128.load(a, 48), v128.load(b, 48), pipeline), 48);
      dst += 64;
      a += 64;
      b += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    v128.store(dst, filter(v128.load(a), v128.load(b), pipeline));
    dst += 16;
    a += 16;
    b += 16;
  }
  return true;
}

export function pcmMixChain(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HANDWRITTEN && handwritten(dst, a, b, blocks, 0)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pcmMix(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pcmGain(v128.load(dst + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pcmCeiling(v128.load(dst + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pcmFloor(v128.load(dst + offset)));
  }
}

export function lumaMaskChain(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HANDWRITTEN && handwritten(dst, a, b, blocks, 1)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, lumaGain(v128.load(a + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, lumaBlend(v128.load(dst + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, lumaMask(v128.load(dst + offset)));
  }
}

export function floatBlendChain(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HANDWRITTEN && handwritten(dst, a, b, blocks, 2)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, floatBlend(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, floatBias(v128.load(dst + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, floatFloor(v128.load(dst + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, floatCeiling(v128.load(dst + offset)));
  }
}
