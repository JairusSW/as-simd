@inline function counts(dst: usize, src: usize, other: usize, blocks: u32, kind: i32): void {
  while (blocks--) {
    let lo = load<u64>(src), hi = load<u64>(src, 8);
    if (kind == 1) {
      lo &= load<u64>(other); hi &= load<u64>(other, 8);
    } else if (kind == 2) {
      lo ^= load<u64>(other); hi ^= load<u64>(other, 8);
    }
    // Check the entire output span before modifying its first word.
    store<u64>(dst, popcnt(hi), 8);
    store<u64>(dst, popcnt(lo));
    dst += 16; src += 16; other += 16;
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
