export function xorFeedback(dst: usize, side: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(dst + offset), v128.load(input + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(side + offset, v128.xor(v128.load(dst + offset), v128.load(side + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(dst + offset), v128.load(side + offset)));
  }
}

export function thresholdFeedback(dst: usize, side: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(dst + offset), v128.load(input + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(side + offset, i8x16.max_u(v128.load(dst + offset), v128.load(side + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.min_u(v128.load(dst + offset), v128.load(side + offset)));
  }
}

export function floatFeedback(dst: usize, side: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, f32x4.add(f32x4.mul(v128.load(dst + offset), f32x4.splat(0.75)),
      f32x4.mul(v128.load(input + offset), f32x4.splat(0.25))));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(side + offset, f32x4.add(v128.load(dst + offset), v128.load(side + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, f32x4.min(v128.load(dst + offset), v128.load(side + offset)));
  }
}
