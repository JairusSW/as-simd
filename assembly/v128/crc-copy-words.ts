@inline function copyWord(src: usize, dst: usize): u64 {
  const raw = load<u64>(src);
  const lowBytes: u64 = 0x00ff00ff00ff00ff;
  store<u64>(dst, ((raw & lowBytes) << 8) | ((raw >> 8) & lowBytes));
  const lowSamples: u64 = 0x0000ffff0000ffff;
  return ((raw & lowSamples) << 16) | ((raw >> 16) & lowSamples);
}

@inline function reduceWords(word: u64): u64 {
  const hi = (word >> 15) & 0x0001ffff0001ffff;
  return (word & 0x00007fff00007fff) ^ hi ^ (hi << 1);
}

@inline function updateWords(state: u64, word: u64): u64 {
  return reduceWords(word ^ (state << 4) ^ (state << 1));
}

@inline function reduce15(x: u32): u32 {
  const hi = x >> 15;
  return (x & 0x7fff) ^ hi ^ (hi << 1);
}

@inline function appendResidue(crc: u32, next: u32): u32 {
  return reduce15((crc << 4) ^ (crc << 2)) ^ next;
}

// The caller checks spans, disjointness, and the table before entering.
export function copyCrc16(src: usize, dst: usize, count: u32, seed: u16, table: usize): u16 {
  let a = copyWord(src, dst) ^ (u64(seed) << 16);
  let b = copyWord(src + 8, dst + 8);
  let c = copyWord(src + 16, dst + 16);
  let d = copyWord(src + 24, dst + 24);
  let parityAB = a ^ b, parityCD = c ^ d;
  a = reduceWords(a);
  b = reduceWords(b);
  c = reduceWords(c);
  d = reduceWords(d);
  src += 32;
  dst += 32;
  count -= 16;
  while (count >= 16) {
    const w = copyWord(src, dst), x = copyWord(src + 8, dst + 8);
    const y = copyWord(src + 16, dst + 16), z = copyWord(src + 24, dst + 24);
    parityAB ^= w ^ x;
    parityCD ^= y ^ z;
    a = updateWords(a, w);
    b = updateWords(b, x);
    c = updateWords(c, y);
    d = updateWords(d, z);
    src += 32;
    dst += 32;
    count -= 16;
  }
  let crc = appendResidue(u32(a), u32(a >> 32));
  crc = appendResidue(appendResidue(crc, u32(b)), u32(b >> 32));
  crc = appendResidue(appendResidue(crc, u32(c)), u32(c >> 32));
  crc = appendResidue(appendResidue(crc, u32(d)), u32(d >> 32));
  crc = reduce15((crc << 2) ^ (crc << 1));
  crc ^= (0 - u32(popcnt(parityAB ^ parityCD ^ u64(crc)) & 1)) & 0x8003;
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
