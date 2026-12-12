@inline function consume(dst: usize, a: usize, b: usize, offset: usize, operation: i32): v128 {
  const x = v128.load(a + offset), y = v128.load(b + offset);
  const value = operation == 0 ? v128.and(x, y) : operation == 1 ? v128.or(x, y) : v128.xor(x, y);
  v128.store(dst + offset, value);
  return i16x8.extadd_pairwise_i8x16_u(i8x16.popcnt(value));
}

@inline function count(dst: usize, a: usize, b: usize, blocks: u32, operation: i32): u32 {
  let total: u32 = 0;
  while (blocks) {
    let left = min<u32>(blocks, 128);
    blocks -= left;
    let even = i16x8.splat(0), odd = i16x8.splat(0);
    while (left >= 4) {
      even = i16x8.add(even, consume(dst, a, b, 0, operation));
      odd = i16x8.add(odd, consume(dst, a, b, 16, operation));
      even = i16x8.add(even, consume(dst, a, b, 32, operation));
      odd = i16x8.add(odd, consume(dst, a, b, 48, operation));
      dst += 64;
      a += 64;
      b += 64;
      left -= 4;
    }
    while (left--) {
      even = i16x8.add(even, consume(dst, a, b, 0, operation));
      dst += 16;
      a += 16;
      b += 16;
    }
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.add(even, odd));
    total += u32(i32x4.extract_lane(words, 0) + i32x4.extract_lane(words, 1) +
      i32x4.extract_lane(words, 2) + i32x4.extract_lane(words, 3));
  }
  return total;
}

export function intersectionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 0);
}

export function unionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 1);
}

export function xorCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(dst, a, b, blocks, 2);
}
