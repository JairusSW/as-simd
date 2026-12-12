const MIX1: u64 = 0xff51afd7ed558ccd;
const MIX2: u64 = 0xc4ceb9fe1a85ec53;

@inline function signal(bits: v128): v128 {
  // Convert packed 23-bit readings to [1, 2) as finite f32 samples.
  const normal = v128.or(v128.and(bits, i32x4.splat(0x007fffff)), i32x4.splat(0x3f800000));
  return f32x4.sub(normal, f32x4.splat(1.5));
}

@inline function preview(a: v128, b: v128): v128 {
  const mix = f32x4.add(f32x4.mul(signal(a), f32x4.splat(0.75)), f32x4.mul(signal(b), f32x4.splat(0.25)));
  return f32x4.mul(mix, f32x4.sub(f32x4.splat(1.25), f32x4.mul(mix, mix)));
}

@inline function fingerprint(a: v128, b: v128): v128 {
  let h = v128.xor(a, b);
  h = i64x2.mul(v128.xor(h, i64x2.shr_u(h, 33)), i64x2.splat(MIX1));
  h = i64x2.mul(v128.xor(h, i64x2.shr_u(h, 33)), i64x2.splat(MIX2));
  return v128.xor(h, i64x2.shr_u(h, 33));
}

@inline function hash(h: u64): u64 {
  h = (h ^ (h >> 33)) * MIX1;
  h = (h ^ (h >> 33)) * MIX2;
  return h ^ (h >> 33);
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function step(dst: usize, hashes: usize, a: usize, b: usize, offset: usize): void {
  const left = v128.load(a + offset);
  const right = v128.load(b + offset);
  const low = u64(i64x2.extract_lane(left, 0) ^ i64x2.extract_lane(right, 0));
  const high = u64(i64x2.extract_lane(left, 1) ^ i64x2.extract_lane(right, 1));
  v128.store(dst + offset, preview(left, right));
  store<u64>(hashes + offset, hash(low));
  store<u64>(hashes + offset, hash(high), 8);
}

export function signalFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4) {
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && u64(hashes) + span <= limit &&
        u64(a) + span <= limit && u64(b) + span <= limit &&
        disjoint(dst, hashes, span) && disjoint(dst, a, span) && disjoint(dst, b, span) &&
        disjoint(hashes, a, span) && disjoint(hashes, b, span)) {
      let i: u32 = 0;
      for (; blocks - i >= 4; i += 4) {
        const offset = usize(i) << 4;
        step(dst, hashes, a, b, offset);
        step(dst, hashes, a, b, offset + 16);
        step(dst, hashes, a, b, offset + 32);
        step(dst, hashes, a, b, offset + 48);
      }
      for (; i < blocks; i++) step(dst, hashes, a, b, usize(i) << 4);
      return;
    }
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, preview(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, fingerprint(v128.load(a + offset), v128.load(b + offset)));
  }
}
