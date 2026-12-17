// The same update as parity-update.ts, with separate choices for P and Q.
// Keep both loads of each output word pair ahead of either store.
@inline function packed14(x: u64): u64 {
  const low = x & 0x1f1f1f1f1f1f1f1f;
  const lanes: u64 = 0x0101010101010101;
  const bit5 = ((x >> 5) & lanes) * 221;
  const bit6 = ((x >> 6) & lanes) * 167;
  const bit7 = ((x >> 7) & lanes) * 83;
  return ((low << 1) ^ (low << 2) ^ (low << 3)) ^ (bit5 ^ bit6 ^ bit7);
}

@inline function vector14(x: v128): v128 {
  const low = i8x16(0, 14, 28, 18, 56, 54, 36, 42, 112, 126, 108, 98, 72, 70, 84, 90);
  const high = i8x16(0, -32, -35, 61, -89, 71, 122, -102, 83, -77, -114, 110, -12, 20, 41, -55);
  const mask = i8x16.splat(15);
  return v128.xor(i8x16.swizzle(low, v128.and(x, mask)),
    i8x16.swizzle(high, v128.and(i16x8.shr_u(x, 4), mask)));
}

@inline function updateWords(dst: usize, lo: u64, hi: u64): void {
  const a = load<u64>(dst);
  const b = load<u64>(dst, 8);
  store<u64>(dst, a ^ lo);
  store<u64>(dst, b ^ hi, 8);
}

export function updateParity(p: usize, q: usize, before: usize, after: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(AS_SIMD_PARITY_WORDS)) {
      const lo = load<u64>(before) ^ load<u64>(after);
      const hi = load<u64>(before, 8) ^ load<u64>(after, 8);
      updateWords(p, lo, hi);
      updateWords(q, packed14(lo), packed14(hi));
    } else {
      const delta = v128.xor(v128.load(before), v128.load(after));
      if (isDefined(AS_SIMD_PARITY_MIX_P)) {
        updateWords(p, <u64>i64x2.extract_lane(delta, 0), <u64>i64x2.extract_lane(delta, 1));
      } else {
        v128.store(p, v128.xor(v128.load(p), delta));
      }
      if (isDefined(AS_SIMD_PARITY_MIX_Q)) {
        updateWords(q, packed14(<u64>i64x2.extract_lane(delta, 0)), packed14(<u64>i64x2.extract_lane(delta, 1)));
      } else {
        v128.store(q, v128.xor(v128.load(q), vector14(delta)));
      }
    }
    p += 16;
    q += 16;
    before += 16;
    after += 16;
  }
}
