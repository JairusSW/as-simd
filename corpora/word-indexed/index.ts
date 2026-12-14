export function pcmMagnitude(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.abs(v128.load(src + offset)));
  }
}

export function lumaBrightness(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + usize(i) * 16, i8x16.add_sat_u(v128.load(src + usize(i) * 16), i8x16.splat(24)));
}

export function thresholdImage(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    v128.store(offset + dst, i8x16.gt_u(v128.load(src + offset), i8x16.splat(95)));
  }
}

export function vectorGain(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, f32x4.mul(v128.load(src + offset), f32x4.splat(0.75)));
  }
}

export function vectorBias(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (usize(i) << 4), f32x4.add(v128.load((usize(i) << 4) + src), f32x4.splat(1.25)));
}
