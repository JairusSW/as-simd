@inline function count32(dst: usize, a: usize, b: usize, blocks: u32, operation: i32): void {
  while (blocks--) {
    let bits = v128.load(a);
    if (operation == 1) bits = v128.and(bits, v128.load(b));
    if (operation == 2) bits = v128.xor(bits, v128.load(b));
    v128.store(dst, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(i8x16.popcnt(bits))));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function bitmapCardinality(dst: usize, a: usize, b: usize, blocks: u32): void {
  count32(dst, a, b, blocks, 0);
}

export function bitmapIntersection(dst: usize, a: usize, b: usize, blocks: u32): void {
  count32(dst, a, b, blocks, 1);
}

export function hammingDistance(dst: usize, a: usize, b: usize, blocks: u32): void {
  count32(dst, a, b, blocks, 2);
}
