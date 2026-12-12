const MIX1: u64 = 0xff51afd7ed558ccd;
const MIX2: u64 = 0xc4ceb9fe1a85ec53;

@inline function sample(bits: u32): f32 {
  return reinterpret<f32>((bits & 0x007fffff) | 0x3f800000) - f32(1.5);
}

@inline function clip(a: u32, b: u32): f32 {
  const mix = sample(a) * f32(0.75) + sample(b) * f32(0.25);
  return mix * (f32(1.25) - mix * mix);
}

@inline function hash(h: u64): u64 {
  h = (h ^ (h >> 33)) * MIX1;
  h = (h ^ (h >> 33)) * MIX2;
  return h ^ (h >> 33);
}

@inline function checkBlock(ptr: usize, limit: u64): void {
  if (u64(ptr) + 16 > limit) unreachable();
}

@inline function signal(dst: usize, a: usize, b: usize, limit: u64, check: bool): void {
  if (check) {
    checkBlock(a, limit);
    checkBlock(b, limit);
  }
  const s0 = clip(load<u32>(a), load<u32>(b));
  const s1 = clip(load<u32>(a, 4), load<u32>(b, 4));
  const s2 = clip(load<u32>(a, 8), load<u32>(b, 8));
  const s3 = clip(load<u32>(a, 12), load<u32>(b, 12));
  if (check) checkBlock(dst, limit);
  store<f32>(dst, s0);
  store<f32>(dst, s1, 4);
  store<f32>(dst, s2, 8);
  store<f32>(dst, s3, 12);
}

@inline function fingerprint(dst: usize, a: usize, b: usize, limit: u64, check: bool): void {
  if (check) {
    checkBlock(a, limit);
    checkBlock(b, limit);
  }
  const lo = hash(load<u64>(a) ^ load<u64>(b));
  const hi = hash(load<u64>(a, 8) ^ load<u64>(b, 8));
  if (check) checkBlock(dst, limit);
  store<u64>(dst, lo);
  store<u64>(dst, hi, 8);
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

export function signalFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  const limit = u64(memory.size()) << 16;
  const span = u64(blocks) << 4;
  if (u64(dst) + span <= limit && u64(hashes) + span <= limit &&
      u64(a) + span <= limit && u64(b) + span <= limit &&
      disjoint(dst, hashes, span) && disjoint(dst, a, span) && disjoint(dst, b, span) &&
      disjoint(hashes, a, span) && disjoint(hashes, b, span)) {
    for (let i: u32 = 0; i < blocks; i++) {
      const at = usize(i) << 4;
      signal(dst + at, a + at, b + at, limit, false);
      fingerprint(hashes + at, a + at, b + at, limit, false);
    }
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const at = usize(i) << 4;
    signal(dst + at, a + at, b + at, limit, true);
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const at = usize(i) << 4;
    fingerprint(hashes + at, a + at, b + at, limit, true);
  }
}
