// Pair consecutive signed 8-bit features and weights into i32 partial sums.
export function dotPairs(dst: usize, samples: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load8x8_s(samples);
    const b = v128.load8x8_s(weights);
    v128.store(dst, i32x4.dot_i16x8_s(a, b));
    dst += 16;
    samples += 8;
    weights += 8;
  }
}
