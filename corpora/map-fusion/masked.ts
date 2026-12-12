export function maskedLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const luma = v128.load(dst + offset);
    const adjusted = i8x16.add_sat_u(luma, i8x16.splat(24));
    const mask = i8x16.gt_u(v128.load(a + offset), i8x16.splat(121));
    v128.store(dst + offset, v128.bitselect(adjusted, v128.load(b + offset), mask));
  }
}

export function maskedPcm(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const mixed = v128.load(dst + offset);
    const limited = i16x8.min_s(mixed, i16x8.splat(11000));
    const mask = i16x8.gt_s(v128.load(b + offset), i16x8.splat(0));
    v128.store(dst + offset, v128.bitselect(limited, v128.load(a + offset), mask));
  }
}
