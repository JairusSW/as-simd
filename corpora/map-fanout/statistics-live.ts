export function forwardStatisticsLive(dst: usize, mids: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mids + off, i16x8.add_sat_u(v128.load(a + off), i16x8.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(dst + off, v128.xor(v128.load(mids + off), v128.load(b + off)));
  }
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    peak = i16x8.max_u(peak, v128.load(mids + (usize(i) << 4)));
  }
  let contrast = i16x8.splat(i16(-1));
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    contrast = i16x8.min_u(contrast, v128.xor(peak, value));
  }
  return (u32(i16x8.extract_lane_u(peak, 2)) << 16) | i16x8.extract_lane_u(contrast, 3);
}

export function forwardRawHalfwordCount(dst: usize, mids: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mids + off, i16x8.add_sat_u(v128.load(a + off), i16x8.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(dst + off, v128.xor(v128.load(mids + off), v128.load(b + off)));
  }
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    count += popcnt(i16x8.bitmask(v128.load(dst + (usize(i) << 4))));
  }
  return count;
}
