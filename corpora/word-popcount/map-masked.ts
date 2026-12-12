export function xorLowNibbleCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.and(v128.load(dst + (usize(i) << 4)), i8x16.splat(15));
    sum += u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
  }
  return sum;
}
