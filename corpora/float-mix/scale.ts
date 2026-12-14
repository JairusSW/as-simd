// Audio gain, premultiplication of HDR samples, and integer power normalization.
export function audioGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(src), f32x4.splat(2.0)));
    dst += 16;
    src += 16;
  }
}

export function hdrAttenuation(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(f32x4.splat(0.25), v128.load(src)));
    dst += 16;
    src += 16;
  }
}

export function normalizePower(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4.splat(4.0)));
    dst += 16;
    src += 16;
  }
}
