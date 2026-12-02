@inline function count64(x: u64): u64 {
  if (HAND) return popcnt(x);
  x -= (x >> 1) & 0x5555555555555555;
  x = (x & 0x3333333333333333) + ((x >> 2) & 0x3333333333333333);
  x = (x + (x >> 4)) & 0x0f0f0f0f0f0f0f0f;
  return (x * 0x0101010101010101) >> 56;
}

@inline function counts(dst: usize, src: usize, other: usize, blocks: u32, kind: i32): void {
  while (blocks--) {
    for (let word = 0; word < 2; ++word) {
      let x = load<u64>(src);
      if (kind == 1) x &= load<u64>(other);
      if (kind == 2) x ^= load<u64>(other);
      store<u64>(dst, count64(x));
      dst += 8; src += 8; other += 8;
    }
  }
}
export function bitmapCardinality(dst: usize, src: usize, other: usize, blocks: u32): void {
  counts(dst, src, other, blocks, 0);
}
export function bitmapIntersection(dst: usize, src: usize, other: usize, blocks: u32): void {
  counts(dst, src, other, blocks, 1);
}
export function hammingDistance(dst: usize, src: usize, other: usize, blocks: u32): void {
  counts(dst, src, other, blocks, 2);
}
