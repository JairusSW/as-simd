@inline function twice(x: u64): u64 {
  const c = (x >> 7) & 0x0101010101010101;
  return ((x << 1) & 0xfefefefefefefefe) ^ (c | (c << 2) | (c << 3) | (c << 4));
}

@inline function times14(x: u64): u64 {
  if (isDefined(AS_SIMD_HAND_AFFINE)) {
    const low = x & 0x1f1f1f1f1f1f1f1f;
    const mask: u64 = 0x0101010101010101;
    const bit5 = ((x >> 5) & mask) * 221;
    const bit6 = ((x >> 6) & mask) * 167;
    const bit7 = ((x >> 7) & mask) * 83;
    return ((low << 1) ^ (low << 2) ^ (low << 3)) ^ (bit5 ^ bit6 ^ bit7);
  }
  const x2 = twice(x);
  const x4 = twice(x2);
  return x2 ^ x4 ^ twice(x4);
}

export function recoverTwo(dst: usize, p: usize, q: usize, blocks: u32): void {
  let words = blocks << 1;
  const bytes = <usize>blocks << 4;
  let second = dst + bytes;
  let src = p;
  let n = words;
  while (n--) {
    store<u64>(second, times14(load<u64>(src) ^ load<u64>(q)));
    src += 8; q += 8; second += 8;
  }
  second = dst + bytes;
  while (words--) {
    store<u64>(dst, load<u64>(p) ^ load<u64>(second));
    p += 8; second += 8; dst += 8;
  }
}
