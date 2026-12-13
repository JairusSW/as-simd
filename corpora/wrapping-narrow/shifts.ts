// A fixed gain with wrapping output, followed by a per-sample bias.
@inline function gain(x: v128, bias: v128): v128 {
  if (HAND) return i16x8.add(i16x8.shl(x, 3), bias);
  const lo = i32x4.add(i32x4.shl(i32x4.extend_low_i16x8_s(x), 3), i32x4.extend_low_i16x8_u(bias));
  const hi = i32x4.add(i32x4.shl(i32x4.extend_high_i16x8_s(x), 3), i32x4.extend_high_i16x8_u(bias));
  return i16x8.narrow_i32x4_u(v128.and(lo, i32x4.splat(65535)), v128.and(hi, i32x4.splat(65535)));
}

// A reversible bit rotation of byte samples before differencing.
@inline function rotateDelta(x: v128, reference: v128): v128 {
  if (HAND) return i8x16.sub(v128.or(i8x16.shl(x, 3), i8x16.shr_u(x, 5)), reference);
  const lo = i16x8.extend_low_i8x16_u(x);
  const hi = i16x8.extend_high_i8x16_u(x);
  const low = i16x8.sub(v128.or(i16x8.shl(lo, 3), i16x8.shr_u(lo, 5)), i16x8.extend_low_i8x16_u(reference));
  const high = i16x8.sub(v128.or(i16x8.shl(hi, 3), i16x8.shr_u(hi, 5)), i16x8.extend_high_i8x16_u(reference));
  return i8x16.narrow_i16x8_u(v128.and(low, i16x8.splat(255)), v128.and(high, i16x8.splat(255)));
}

// Remove low PCM bits with sign extension and subtract a predictor.
@inline function residual(x: v128, predictor: v128): v128 {
  if (HAND) return i16x8.sub(i16x8.shr_s(x, 3), predictor);
  const lo = i32x4.sub(i32x4.shr_s(i32x4.extend_low_i16x8_s(x), 3), i32x4.extend_low_i16x8_s(predictor));
  const hi = i32x4.sub(i32x4.shr_s(i32x4.extend_high_i16x8_s(x), 3), i32x4.extend_high_i16x8_s(predictor));
  return i16x8.narrow_i32x4_u(v128.and(lo, i32x4.splat(65535)), v128.and(hi, i32x4.splat(65535)));
}

export function pcmGainShift(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, gain(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}

export function rotateByteDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, rotateDelta(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}

export function pcmQuantizedResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, residual(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}
