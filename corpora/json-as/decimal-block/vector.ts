@inline
export function decimalBlock(p: usize): u32 {
  const digits = i16x8.sub(v128.load(p), i16x8.splat(48));
  if (v128.any_true(i16x8.gt_u(digits, i16x8.splat(9)))) return u32.MAX_VALUE;
  const pairs = i32x4.dot_i16x8_s(digits, i16x8(1000, 100, 10, 1, 1000, 100, 10, 1));
  const groups = i32x4.add(pairs, i32x4.shuffle(pairs, pairs, 1, 0, 3, 2));
  return i32x4.extract_lane(groups, 0) * 10000 + i32x4.extract_lane(groups, 2);
}
