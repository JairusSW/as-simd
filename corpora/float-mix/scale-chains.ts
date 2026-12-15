// The ordered stages are observable when floating-point intermediates overflow or underflow.

export function audioCalibration(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(f32x4.mul(f32x4.mul(v128.load(src), f32x4.splat(8.0)), f32x4.splat(0.25)), f32x4.splat(2.0)));
    dst += 16;
    src += 16;
  }
}

export function temporaryAttenuation(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(f32x4.div(v128.load(src), f32x4.splat(4294967296.0)), f32x4.splat(4294967296.0)));
    dst += 16;
    src += 16;
  }
}

export function invertedEnvelope(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.neg(f64x2.abs(f64x2.mul(f64x2.mul(f64x2.div(v128.load(src), f64x2.splat(8.0)), f64x2.splat(-16.0)), f64x2.splat(4.0)))));
    dst += 16;
    src += 16;
  }
}

export function scientificGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.mul(f64x2.mul(f64x2.div(f64x2.mul(v128.load(src), f64x2.splat(1.2676506002282294e+30)), f64x2.splat(1125899906842624.0)), f64x2.splat(32.0)), f64x2.splat(0.5)));
    dst += 16;
    src += 16;
  }
}
