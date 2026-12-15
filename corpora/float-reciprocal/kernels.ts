// Separate channel and unit conversions. The source expresses a division
// so the exact optimization can act even without precomputed reciprocals.
export function stereoPcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4(32768, -32768, 32768, -32768)));
    dst += 16;
    src += 16;
  }
}

export function imageChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4(256, 1024, 4096, 1)));
    dst += 16;
    src += 16;
  }
}

export function unitConversion(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.div(v128.load(src), f64x2(1024, 1048576)));
    dst += 16;
    src += 16;
  }
}

export function distanceBinning(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bin = f64x2.splat(-256);
  while (blocks--) {
    v128.store(dst, f64x2.div(v128.load(src), bin));
    dst += 16;
    src += 16;
  }
}
