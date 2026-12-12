export function liveThree(left: usize, middle: usize, right: usize, src: usize, blocks: u32): u32 {
  let i: u32, j: u32, k: u32;
  for (i = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(left + off, i8x16.add_sat_u(v128.load(src + off), i8x16.splat(24)));
  }
  for (j = 0; j < blocks; ++j) {
    const off = usize(j) << 4;
    v128.store(middle + off, i8x16.gt_u(v128.load(src + off), i8x16.splat(95)));
  }
  for (k = 0; k < blocks; ++k) {
    const off = usize(k) << 4;
    v128.store(right + off, v128.xor(v128.load(src + off), i8x16.splat(127)));
  }
  return i + 3 * j + 5 * k;
}

export function mixedBitselect(left: usize, right: usize, a: usize, b: usize, masks: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(left + off, i16x8.add_sat_s(v128.load(a + off), v128.load(b + off)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    const value = v128.bitselect(v128.load(a + off), v128.load(b + off), v128.load(masks + off));
    v128.store(right + off, value);
  }
}
