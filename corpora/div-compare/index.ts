// Detect mixed stereo samples above half of the calibrated full-scale level.
export function audioGate(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const sum = f32x4.add(v128.load(left), v128.load(right));
    const mask = HAND ? f32x4.gt(sum, f32x4.splat(1.5)) :
      f32x4.gt(f32x4.div(sum, f32x4.splat(3)), f32x4.splat(0.5));
    v128.store(dst, mask);
    dst += 16;
    left += 16;
    right += 16;
  }
}

// Compare calibrated sensor channels that use different gains and polarities.
export function sensorGate(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ?
      f32x4.ge(v128.xor(sample, i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE)), f32x4(1.5, 1.5, 2.5, 2.5)) :
      f32x4.ge(f32x4.div(sample, f32x4(3, -3, 5, -5)), f32x4.splat(0.5));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Compare a measurement expressed in millimetres against a threshold in metres.
export function distanceGate64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ? f64x2.le(sample, f64x2.splat(500)) :
      f64x2.le(f64x2.div(sample, f64x2.splat(1000)), f64x2.splat(0.5));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}
