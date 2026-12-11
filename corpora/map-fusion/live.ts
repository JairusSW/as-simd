export function observe(dst: usize, src: usize, blocks: u32): u32 {
  let written: usize = 7, scanned: usize = 11;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    written = usize(i) << 4;
    v128.store(dst + written, i8x16.add_sat_u(v128.load(src + written), i8x16.splat(32)));
  }
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    scanned = usize(j) << 4;
    v128.store(dst + scanned, i8x16.gt_u(v128.load(dst + scanned), i8x16.splat(120)));
  }
  return i * 11 + j * 3 + u32(written) * 5 + u32(scanned);
}
