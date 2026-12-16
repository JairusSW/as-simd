// An IQ receiver accepts samples only after their magnitude clears the gate.
export function iqGate(dst: usize, re: usize, im: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(re), y = v128.load(im);
    const power = f32x4.add(f32x4.mul(x, x), f32x4.mul(y, y));
    const mask = HAND ? f32x4.gt(power, f32x4.splat(reinterpret<f32>(0x3e800001))) :
      f32x4.gt(f32x4.sqrt(power), f32x4.splat(0.5));
    v128.store(dst, mask);
    dst += 16;
    re += 16;
    im += 16;
  }
}

// Screen pairs of projected positions by their distance on one axis.
export function distanceLimit(dst: usize, src: usize, other: usize, blocks: u32): void {
  while (blocks--) {
    const delta = f32x4.sub(v128.load(src), v128.load(other));
    const squared = f32x4.mul(delta, delta);
    const mask = HAND ? f32x4.le(squared, f32x4.splat(reinterpret<f32>(0x40800001))) :
      f32x4.le(f32x4.sqrt(squared), f32x4.splat(2.0));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
    other += 16;
  }
}

export function radiusGate64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const squared = v128.load(src);
    const mask = HAND ? f64x2.gt(squared, f64x2.splat(reinterpret<f64>(0x400fffffffffffff))) :
      f64x2.ge(f64x2.sqrt(squared), f64x2.splat(2.0));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}
