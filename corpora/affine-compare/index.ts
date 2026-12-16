// Gate a calibrated IQ magnitude computed from real and imaginary components.
export function calibratedMagnitude(dst: usize, re: usize, im: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(re), y = v128.load(im);
    const magnitudeSquared = f32x4.add(f32x4.mul(x, x), f32x4.mul(y, y));
    const mask = HAND ? f32x4.ge(magnitudeSquared, f32x4.splat(reinterpret<f32>(0x40800002))) :
      f32x4.gt(f32x4.div(f32x4.add(f32x4.mul(f32x4.sqrt(magnitudeSquared), f32x4.splat(3)), f32x4.splat(4)),
        f32x4.splat(5)), f32x4.splat(2));
    v128.store(dst, mask);
    dst += 16;
    re += 16;
    im += 16;
  }
}

// Classify a normalized sensor stream after applying gain and a baseline offset.
export function calibratedSensor(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ? f32x4.ge(sample, f32x4.splat(0.5)) :
      f32x4.ge(f32x4.div(f32x4.sub(f32x4.mul(sample, f32x4.splat(5)), f32x4.splat(1)), f32x4.splat(3)), f32x4.splat(0.5));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Screen a reversed-axis measurement after converting units and shifting its origin.
export function calibratedDistance64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ? f64x2.le(sample, f64x2.splat(reinterpret<f64>(0x3ff3333333333336))) :
      f64x2.le(f64x2.sub(f64x2.splat(7), f64x2.mul(f64x2.div(sample, f64x2.splat(-3)), f64x2.splat(5))), f64x2.splat(9));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}
