export function cardinalityTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += u32(popcnt(load<u64>(a)) + popcnt(load<u64>(a, 8)));
    a += 16;
  }
  return total;
}

export function hammingTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += u32(popcnt(load<u64>(a) ^ load<u64>(b)) + popcnt(load<u64>(a, 8) ^ load<u64>(b, 8)));
    a += 16;
    b += 16;
  }
  return total;
}

export function maskedIntersectionTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += u32(popcnt(load<u64>(a) & ~load<u64>(b)) + popcnt(load<u64>(a, 8) & ~load<u64>(b, 8)));
    a += 16;
    b += 16;
  }
  return total;
}
