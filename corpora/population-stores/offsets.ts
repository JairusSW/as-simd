export function markShifted(dst: usize, a: usize, b: usize, count: u32): u32 {
  let total: u32 = 0;
  while (count--) {
    const value = v128.or(v128.load(a, 8), v128.load(b, 3));
    v128.store(dst, value, 23);
    total += u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
    a += 16;
    b += 16;
    dst += 16;
  }
  return total;
}
