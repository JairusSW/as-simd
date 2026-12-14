// Multiply unnormalized 8-bit luma and alpha into a 16-bit plane.
export function lumaAlpha(dst: usize, luma: usize, alpha: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load8x8_u(luma), opacity = v128.load8x8_u(alpha);
    v128.store(dst, i16x8.mul(x, opacity));
    luma += 8;
    alpha += 8;
    dst += 16;
  }
}

// Accumulate two signed 16-bit PCM channels into 32-bit samples.
export function pcmMix32(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load16x4_s(left), b = v128.load16x4_s(right);
    v128.store(dst, i32x4.add(a, b));
    left += 8;
    right += 8;
    dst += 16;
  }
}

// Windowing step for signed PCM using signed Q15 coefficients.
export function pcmWindow(dst: usize, pcm: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(pcm), weight = v128.load16x4_s(weights);
    v128.store(dst, i32x4.mul(x, weight));
    pcm += 8;
    weights += 8;
    dst += 16;
  }
}

// Fixed-point gain can be an unsigned halfword even when PCM is signed.
export function pcmGain(dst: usize, pcm: usize, gain: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(pcm), factor = v128.load16x4_u(gain);
    v128.store(dst, i32x4.mul(x, factor));
    pcm += 8;
    gain += 8;
    dst += 16;
  }
}
