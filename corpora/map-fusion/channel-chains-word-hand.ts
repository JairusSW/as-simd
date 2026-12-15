import {
  cameraToOpaqueArgb as plainCameraToOpaqueArgb,
  stereoToOffsetBinary as plainStereoToOffsetBinary,
  inverseAlphaPreview as plainInverseAlphaPreview,
} from "./channel-chains";

@inline function safe(dst: usize, src: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + span <= limit && u64(src) + span <= limit &&
    (dst <= src || u64(src) + span <= u64(dst));
}

@inline function reversePair(word: u64): u64 {
  return u64(bswap(u32(word))) | (u64(bswap(u32(word >> 32))) << 32);
}

@inline function inverseAlpha(word: u64): u64 {
  const alpha = ((word >> 24) & 0x000000ff000000ff) * 0x01010101;
  return u64(0xffffffffffffffff) ^ (alpha & 0x00ffffff00ffffff);
}

export function cameraToOpaqueArgb(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const lo = load<u64>(src + pos);
      const hi = load<u64>(src + pos, 8);
      store<u64>(dst + pos, reversePair(lo) | 0x000000ff000000ff);
      store<u64>(dst + pos, reversePair(hi) | 0x000000ff000000ff, 8);
    }
    return;
  }
  plainCameraToOpaqueArgb(dst, src, unused, blocks);
}

export function stereoToOffsetBinary(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const lo = load<u64>(src + pos);
      const hi = load<u64>(src + pos, 8);
      store<u64>(dst + pos, reversePair(lo) ^ 0x8000800080008000);
      store<u64>(dst + pos, reversePair(hi) ^ 0x8000800080008000, 8);
    }
    return;
  }
  plainStereoToOffsetBinary(dst, src, unused, blocks);
}

export function inverseAlphaPreview(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (safe(dst, src, blocks)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const pos = usize(i) << 4;
      const lo = load<u64>(src + pos);
      const hi = load<u64>(src + pos, 8);
      store<u64>(dst + pos, inverseAlpha(lo));
      store<u64>(dst + pos, inverseAlpha(hi), 8);
    }
    return;
  }
  plainInverseAlphaPreview(dst, src, unused, blocks);
}
