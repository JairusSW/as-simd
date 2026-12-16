@inline function bits(value: v128): u32 {
  return u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
}

export function markIntersection(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    const value = v128.and(v128.load(a), v128.load(b));
    v128.store(dst, value);
    total += bits(value);
    a += 16;
    b += 16;
    dst += 16;
  }
  return total;
}

export function markChange(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    const value = v128.xor(v128.load(a), v128.load(b));
    v128.store(dst, value);
    total += bits(value);
    a += 16;
    b += 16;
    dst += 16;
  }
  return total;
}

export function markUnion(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    const value = v128.or(v128.load(a), v128.load(b));
    v128.store(dst, value);
    total += bits(value);
    a += 16;
    b += 16;
    dst += 16;
  }
  return total;
}
