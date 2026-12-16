// Accept a sensor sample once it reaches the third quantized level.
export function quantizedGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(src);
    const mask = HAND ? f32x4.gt(value, f32x4.splat(0.5)) :
      f32x4.ge(f32x4.nearest(f32x4.mul(value, f32x4.splat(5))), f32x4.splat(3));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Group distances into whole bins and keep the first thousand bins.
export function floorDistance(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(src);
    const mask = HAND ? f64x2.lt(value, f64x2.splat(3000)) :
      f64x2.lt(f64x2.floor(f64x2.div(value, f64x2.splat(3))), f64x2.splat(1000));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Test whether an arrival fits a deadline after quantizing fractional ticks.
export function ceilDeadline(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(src);
    const mask = HAND ? f32x4.le(value, f32x4.splat(reinterpret<f32>(0x40780001))) :
      f32x4.le(f32x4.ceil(f32x4.add(value, f32x4.splat(0.125))), f32x4.splat(4));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Gate the truncated display levels of two mixed channels.
export function truncatedMix(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const value = f32x4.add(v128.load(left), v128.load(right));
    const mask = HAND ? f32x4.lt(value, f32x4.splat(2)) :
      f32x4.lt(f32x4.trunc(value), f32x4.splat(2));
    v128.store(dst, mask);
    dst += 16;
    left += 16;
    right += 16;
  }
}
