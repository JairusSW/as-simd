@inline function bits(x: v128): u32 {
  return u32(popcnt(i64x2.extract_lane(x, 0)) + popcnt(i64x2.extract_lane(x, 1)));
}

export function cardinalityTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += bits(v128.load(a));
    a += 16;
  }
  return total;
}

export function hammingTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += bits(v128.xor(v128.load(a), v128.load(b)));
    a += 16;
    b += 16;
  }
  return total;
}

export function maskedIntersectionTotal(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    total += bits(v128.andnot(v128.load(a), v128.load(b)));
    a += 16;
    b += 16;
  }
  return total;
}
