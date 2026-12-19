export function countedLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(a + offset), i8x16.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.gt_u(v128.load(dst + offset), i8x16.splat(121)));
  }
}

export function byteLuma(dst: usize, a: usize, b: usize, length: u32): void {
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(a + offset), i8x16.splat(24)));
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(b + offset)));
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, i8x16.gt_u(v128.load(dst + offset), i8x16.splat(121)));
}

export function byteFloat(dst: usize, a: usize, b: usize, length: u32): void {
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, f32x4.add(f32x4.mul(v128.load(a + offset), f32x4.splat(0.75)),
      f32x4.mul(v128.load(b + offset), f32x4.splat(0.25))));
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, f32x4.add(v128.load(dst + offset), f32x4.splat(0.125)));
  for (let offset: usize = 0; offset < length; offset += 16)
    v128.store(dst + offset, f32x4.min(v128.load(dst + offset), f32x4.splat(1)));
}
