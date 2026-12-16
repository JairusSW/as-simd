// Choose the nearer depth from two buffers, preferring the second sample
// when the first does not compare strictly below it.
export function nearerDepth(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, HAND ? f32x4.pmin(y, x) : v128.bitselect(x, y, f32x4.lt(x, y)));
    a += 16;
    b += 16;
    dst += 16;
  }
}

// Retain the previous envelope when the new measurement does not exceed it.
export function peakEnvelope(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const previous = v128.load(a), sample = v128.load(b);
    v128.store(dst, HAND ? f64x2.pmax(previous, sample)
      : v128.bitselect(sample, previous, f64x2.lt(previous, sample)));
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function limitSpectrum(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const limit = f32x4.splat(1);
  while (blocks--) {
    const value = v128.load(src);
    v128.store(dst, HAND ? f32x4.pmin(value, limit)
      : v128.xor(value, v128.and(v128.xor(value, limit), f32x4.gt(value, limit))));
    src += 16;
    dst += 16;
  }
}
