@inline function counts(word: u64): u64 {
  return u64(popcnt(u32(word))) | (u64(popcnt(u32(word >> 32))) << 32);
}

@inline function count32(dst: usize, a: usize, b: usize, blocks: u32, operation: i32): void {
  while (blocks--) {
    let low = load<u64>(a), high = load<u64>(a, 8);
    if (operation == 1) {
      low &= load<u64>(b);
      high &= load<u64>(b, 8);
    }
    if (operation == 2) {
      low ^= load<u64>(b);
      high ^= load<u64>(b, 8);
    }
    store<u64>(dst, counts(high), 8);
    store<u64>(dst, counts(low));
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
