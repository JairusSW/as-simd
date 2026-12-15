// This comparison assumes the settings provide exact, finite reciprocals.
export function stereoPcm(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const inverse = f32x4.splat(1.0 / load<f32>(settings));
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(src), inverse));
    dst += 16;
    src += 16;
  }
}

export function imageChannels(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const inverse = f32x4.div(f32x4.splat(1), v128.load(settings, 16));
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(src), inverse));
    dst += 16;
    src += 16;
  }
}

export function unitConversion(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const inverse = f64x2.div(f64x2.splat(1), v128.load(settings, 32));
  while (blocks--) {
    v128.store(dst, f64x2.mul(v128.load(src), inverse));
    dst += 16;
    src += 16;
  }
}

export function distanceBinning(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const inverse = f64x2.splat(1.0 / load<f64>(settings, 48));
  while (blocks--) {
    v128.store(dst, f64x2.mul(v128.load(src), inverse));
    dst += 16;
    src += 16;
  }
}
