@inline function reduce(x: v128): v128 {
  const hi = i32x4.shr_u(x, 15);
  return v128.xor(v128.and(x, i32x4.splat(0x7fff)), v128.xor(hi, i32x4.shl(hi, 1)));
}

@inline function update(state: v128, word: v128): v128 {
  return reduce(v128.xor(word, v128.xor(i32x4.shl(state, 4), i32x4.shl(state, 1))));
}

@inline function storeSwapped(dst: usize, raw: v128): void {
  v128.store(dst, i8x16.shuffle(raw, raw, 1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14));
}

@inline function rotateSamples(raw: v128): v128 {
  // The CRC reads 32-bit words in big-endian order. Reversing the four
  // stored bytes locally just exchanges the two original samples.
  return i8x16.shuffle(raw, raw, 2, 3, 0, 1, 6, 7, 4, 5, 10, 11, 8, 9, 14, 15, 12, 13);
}

@inline function copyWords(src: usize, dst: usize): v128 {
  const raw = v128.load(src);
  storeSwapped(dst, raw);
  return rotateSamples(raw);
}

@inline function reduce15(x: u32): u32 {
  const hi = x >> 15;
  return (x & 0x7fff) ^ hi ^ (hi << 1);
}

@inline function appendResidue(crc: u32, next: u32): u32 {
  return reduce15((crc << 4) ^ (crc << 2)) ^ next;
}

// The caller proves valid, disjoint spans, at least one full group,
// and that the CRC table still uses polynomial 0x8005.
export function copyCrc16<Late = i32>(src: usize, dst: usize, count: u32, seed: u16, table: usize): u16 {
  // Mix the initial CRC into the first two bytes of the first word.
  let a = v128.xor(copyWords(src, dst), i32x4.replace_lane(i32x4.splat(0), 0, u32(seed) << 16));
  let b = copyWords(src + 16, dst + 16);
  let parity = v128.xor(a, b);
  a = reduce(a);
  b = reduce(b);
  src += 32;
  dst += 32;
  count -= 16;
  while (count >= 16) {
    if (isBoolean<Late>()) {
      const first = v128.load(src), second = v128.load(src, 16);
      const x = rotateSamples(first), y = rotateSamples(second);
      parity = v128.xor(parity, v128.xor(x, y));
      a = update(a, x);
      b = update(b, y);
      storeSwapped(dst, first);
      storeSwapped(dst + 16, second);
    } else {
      const x = copyWords(src, dst), y = copyWords(src + 16, dst + 16);
      parity = v128.xor(parity, v128.xor(x, y));
      a = update(a, x);
      b = update(b, y);
    }
    src += 32;
    dst += 32;
    count -= 16;
  }
  let crc = appendResidue(i32x4.extract_lane(a, 0), i32x4.extract_lane(a, 1));
  crc = appendResidue(appendResidue(crc, i32x4.extract_lane(a, 2)), i32x4.extract_lane(a, 3));
  crc = appendResidue(appendResidue(crc, i32x4.extract_lane(b, 0)), i32x4.extract_lane(b, 1));
  crc = appendResidue(appendResidue(crc, i32x4.extract_lane(b, 2)), i32x4.extract_lane(b, 3));
  crc = reduce15((crc << 2) ^ (crc << 1));
  const bit = u32(popcnt(i64x2.extract_lane(parity, 0) ^ i64x2.extract_lane(parity, 1) ^ u64(crc))) & 1;
  crc ^= (0 - bit) & 0x8003;
  while (count--) {
    const raw = load<u16>(src);
    store<u16>(dst, bswap<u16>(raw));
    crc = (crc << 8) ^ load<u16>(table + 2 * (((crc >> 8) ^ (raw >> 8)) & 255));
    crc = (crc << 8) ^ load<u16>(table + 2 * (((crc >> 8) ^ u32(raw)) & 255));
    src += 2;
    dst += 2;
  }
  return u16(crc);
}
