// P = A + B, Q = A + 2B after removing the surviving shards.
// In GF(16) modulo x^4 + x + 1, (1 + 2)^-1 = 14.
@inline function twice(x: v128): v128 {
  if (isDefined(AS_SIMD_GF256)) {
    if (isDefined(AS_SIMD_BYTE_LANES)) {
      const reduction = v128.and(i8x16.shr_s(x, 7), i8x16.splat(29));
      return v128.xor(i8x16.add(x, x), reduction);
    }
    const carry = v128.and(i64x2.shr_u(x, 7), i8x16.splat(1));
    const reduction = v128.or(v128.or(carry, i64x2.shl(carry, 2)),
      v128.or(i64x2.shl(carry, 3), i64x2.shl(carry, 4)));
    return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-2)), reduction);
  }
  const carry = v128.and(i64x2.shr_u(x, 3), i8x16.splat(0x11));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-18)), v128.or(carry, i64x2.shl(carry, 1)));
}

@inline function times14(x: v128): v128 {
  if (isDefined(AS_SIMD_HAND_NIBBLES)) {
    if (isDefined(AS_SIMD_GF256)) {
      const low = i8x16(0, 14, 28, 18, 56, 54, 36, 42, 112, 126, 108, 98, 72, 70, 84, 90);
      const high = i8x16(0, -32, -35, 61, -89, 71, 122, -102, 83, -77, -114, 110, -12, 20, 41, -55);
      const mask = i8x16.splat(15);
      return v128.xor(i8x16.swizzle(low, v128.and(x, mask)),
        i8x16.swizzle(high, v128.and(i16x8.shr_u(x, 4), mask)));
    }
    const low = i8x16(0, 14, 15, 1, 13, 3, 2, 12, 9, 7, 6, 8, 4, 10, 11, 5);
    const high = i8x16(0, -32, -16, 16, -48, 48, 32, -64, -112, 112, 96, -128, 64, -96, -80, 80);
    const mask = i8x16.splat(15);
    return v128.or(i8x16.swizzle(low, v128.and(x, mask)),
      i8x16.swizzle(high, v128.and(i16x8.shr_u(x, 4), mask)));
  }
  const x2 = twice(x);
  const x4 = twice(x2);
  return v128.xor(v128.xor(x2, x4), twice(x4));
}

// GF(256) uses Q = A + 92B modulo 0x11d, with the same inverse 14.
// One block holds 32 nibble symbols or 16 byte symbols. Output both missing shards.
export function recoverTwo(dst: usize, p: usize, q: usize, blocks: u32): void {
  const bytes = <usize>blocks << 4;
  if (isDefined(AS_SIMD_HAND_FUSED) && blocks >= 8 && blocks < 0x10000000) {
    const span = u64(bytes), end = u64(dst) + 2 * span;
    const limit = u64(memory.size()) << 16;
    const pEnd = u64(p) + span, qEnd = u64(q) + span;
    if (end <= limit && pEnd <= limit && qEnd <= limit &&
        (pEnd <= u64(dst) || end <= u64(p)) && (qEnd <= u64(dst) || end <= u64(q))) {
      let second = dst + bytes;
      while (blocks--) {
        const parity = v128.load(p);
        const missing = times14(v128.xor(parity, v128.load(q)));
        v128.store(second, missing);
        v128.store(dst, v128.xor(parity, missing));
        p += 16; q += 16; second += 16; dst += 16;
      }
      return;
    }
  }
  const first = dst;
  let second = dst + bytes;
  let src = p;
  let n = blocks;
  while (n--) {
    v128.store(second, times14(v128.xor(v128.load(src), v128.load(q))));
    src += 16; q += 16; second += 16;
  }
  second = first + bytes;
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(p), v128.load(second)));
    p += 16; second += 16; dst += 16;
  }
}
