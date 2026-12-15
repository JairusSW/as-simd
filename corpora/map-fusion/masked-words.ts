import { maskedLuma as handwrittenLuma, maskedPcm as handwrittenPcm } from "./masked";

export function maskedLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HANDWRITTEN) {
    handwrittenLuma(dst, a, b, blocks);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.bitselect(
      i8x16.add_sat_u(v128.load(dst + offset), i8x16.splat(24)),
      v128.load(b + offset),
      i8x16.gt_u(v128.load(a + offset), i8x16.splat(121)),
    ));
  }
}

export function maskedPcm(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HANDWRITTEN) {
    handwrittenPcm(dst, a, b, blocks);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.bitselect(
      i16x8.min_s(v128.load(dst + offset), i16x8.splat(11000)),
      v128.load(a + offset),
      i16x8.gt_s(v128.load(b + offset), i16x8.splat(0)),
    ));
  }
}
