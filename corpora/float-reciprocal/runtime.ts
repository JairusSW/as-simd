export function stereoPcm(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const scale = load<f32>(settings);
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4.splat(scale)));
    dst += 16;
    src += 16;
  }
}

export function imageChannels(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const scale = v128.load(settings, 16);
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), scale));
    dst += 16;
    src += 16;
  }
}

export function unitConversion(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const scale = v128.load(settings, 32);
  while (blocks--) {
    v128.store(dst, f64x2.div(v128.load(src), scale));
    dst += 16;
    src += 16;
  }
}

export function distanceBinning(dst: usize, src: usize, settings: usize, blocks: u32): void {
  const scale = load<f64>(settings, 48);
  while (blocks--) {
    v128.store(dst, f64x2.div(v128.load(src), f64x2.splat(scale)));
    dst += 16;
    src += 16;
  }
}
