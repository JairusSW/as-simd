@inline function countWords(dst: usize, src: usize, other: usize, blocks: u32, kind: i32): void {
  const layout = i8x16(0, 1, 4, 5, 2, 3, 2, 3, 8, 9, 12, 13, 10, 11, 10, 11);
  while (blocks--) {
    let input = v128.load(src);
    if (kind == 1) input = v128.and(input, v128.load(other));
    if (kind == 2) input = v128.xor(input, v128.load(other));
    const pairs = i16x8.extadd_pairwise_i8x16_u(i8x16.popcnt(input));
    const groups = i32x4.extadd_pairwise_i16x8_u(pairs);
    v128.store(dst, i32x4.extadd_pairwise_i16x8_u(i8x16.swizzle(groups, layout)));
    dst += 16;
    src += 16;
    other += 16;
  }
}

export function bitmapCardinality(dst: usize, a: usize, b: usize, blocks: u32): void {
  countWords(dst, a, b, blocks, 0);
}

export function bitmapIntersection(dst: usize, a: usize, b: usize, blocks: u32): void {
  countWords(dst, a, b, blocks, 1);
}

export function hammingDistance(dst: usize, a: usize, b: usize, blocks: u32): void {
  countWords(dst, a, b, blocks, 2);
}
