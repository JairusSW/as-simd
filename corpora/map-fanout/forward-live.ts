export function liveThree(left: usize, middle: usize, right: usize, src: usize, blocks: u32): u32 {
  let i: u32, j: u32, k: u32;
  for (i = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(left + off, i8x16.add_sat_u(v128.load(src + off), i8x16.splat(24)));
  }
  for (j = 0; j < blocks; ++j) {
    const off = usize(j) << 4;
    v128.store(middle + off, i8x16.gt_u(v128.load(left + off), i8x16.splat(95)));
  }
  for (k = 0; k < blocks; ++k) {
    const off = usize(k) << 4;
    v128.store((LIVE_FINAL_INPUT ? src : right) + off,
      v128.and(v128.load(left + off), v128.load(middle + off)));
  }
  return i + 3 * j + 5 * k;
}
