// Full-wave audio rectification, phase inversion, and signed unit scaling.
export function audioEnvelope(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.abs(v128.load(src)));
    dst += 16;
    src += 16;
  }
}

export function negativeMagnitude64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.neg(f64x2.abs(v128.load(src))));
    dst += 16;
    src += 16;
  }
}

export function rectifiedGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.abs(f32x4.mul(v128.load(src), f32x4.splat(2.0))));
    dst += 16;
    src += 16;
  }
}

export function invertAndAttenuate(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4.splat(-4.0)));
    dst += 16;
    src += 16;
  }
}
