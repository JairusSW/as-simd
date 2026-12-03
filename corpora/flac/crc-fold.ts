// 0x18005 = (x + 1) * (x^15 + x + 1). Track parity and the
// degree-15 remainder independently, then reconstruct the 16-bit remainder.
@inline function fold15(value: u32): u32 {
  const hi = value >> 15;
  return (value & 0x7fff) ^ hi ^ (hi << 1);
}
@inline function wordResidue(x: u64): u32 {
  const hi = x >> 60;
  const low60 = (x & 0xfffffffffffffff) ^ hi ^ (hi << 4);
  const middle = u32(low60 >> 30);
  return fold15(fold15((u32(low60) & 0x3fffffff) ^ middle ^ (middle << 2)));
}
export function foldedChecksum(p: usize, end: usize): u16 {
  let residue: u32 = 0;
  let parity: u64 = 0;
  while (end - p >= 8) {
    const word = bswap<u64>(load<u64>(p));
    const q = wordResidue(word);
    // x^64 = x^8 + x^4 and x^16 = x^2 + x modulo x^15 + x + 1.
    residue = fold15((residue << 8) ^ (residue << 4) ^ (q << 2) ^ (q << 1));
    parity ^= word;
    p += 8;
  }
  let crc = residue ^ ((0 - u32(popcnt(parity ^ u64(residue)) & 1)) & 0x8003);
  while (p < end) {
    crc ^= u32(load<u8>(p++)) << 8;
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ ((crc & 0x8000) ? 0x8005 : 0);
  }
  return u16(crc);
}
