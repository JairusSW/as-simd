// Count bits in each 64-bit lane independently.
@inline function counts(dst: usize, src: usize, other: usize, blocks: u32, kind: i32): void {
  while (blocks--) {
    let x = v128.load(src);
    if (kind == 1) x = v128.and(x, v128.load(other));
    if (kind == 2) x = v128.xor(x, v128.load(other));
    const pairs = i16x8.extadd_pairwise_i8x16_u(i8x16.popcnt(x));
    const words = i32x4.extadd_pairwise_i16x8_u(pairs);
    const sums = i64x2.add(words, i64x2.shr_u(words, 32));
    v128.store(dst, v128.and(sums, i64x2.splat(0xffffffff)));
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
