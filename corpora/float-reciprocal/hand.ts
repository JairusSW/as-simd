// Multiplication with independently computed exact binary reciprocals.
export function stereoPcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(src), f32x4(1.0 / 32768.0, -1.0 / 32768.0, 1.0 / 32768.0, -1.0 / 32768.0)));
    dst += 16;
    src += 16;
  }
}

export function imageChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(src), f32x4(1.0 / 256.0, 1.0 / 1024.0, 1.0 / 4096.0, 1.0)));
    dst += 16;
    src += 16;
  }
}

export function unitConversion(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.mul(v128.load(src), f64x2(1.0 / 1024.0, 1.0 / 1048576.0)));
    dst += 16;
    src += 16;
  }
}

export function distanceBinning(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bin = f64x2.splat(-1.0 / 256.0);
  while (blocks--) {
    v128.store(dst, f64x2.mul(v128.load(src), bin));
    dst += 16;
    src += 16;
  }
}
