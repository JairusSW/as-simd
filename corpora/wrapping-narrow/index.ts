// Reversible wrapping 16-bit affine transform. The widened implementation
// keeps a 32-bit intermediate and truncates only when serializing the samples.
@inline function affine(x: v128, gain: v128, bias: v128): v128 {
  if (HAND) return i16x8.add(i16x8.mul(x, gain), bias);
  const mask = i32x4.splat(65535);
  const lo = i32x4.add(i32x4.extmul_low_i16x8_s(x, gain), i32x4.extend_low_i16x8_u(bias));
  const hi = i32x4.add(i32x4.extmul_high_i16x8_s(x, gain), i32x4.extend_high_i16x8_u(bias));
  return i16x8.narrow_i32x4_u(v128.and(lo, mask), v128.and(hi, mask));
}

export function pcmAffine(dst: usize, src: usize, bias: usize, blocks: u32): void {
  const gain = i16x8.splat(-17);
  while (blocks--) {
    v128.store(dst, affine(v128.load(src), gain, v128.load(bias)));
    dst += 16; src += 16; bias += 16;
  }
}

// Interleaved channels use different reversible predictors in their two halves.
@inline function color(x: v128, y: v128): v128 {
  if (HAND) return i8x16.add(i8x16.sub(x, y), i8x16(
    7, 7, 7, 7, 7, 7, 7, 7, -15, -15, -15, -15, -15, -15, -15, -15));
  const mask = i16x8.splat(255);
  const lo = i16x8.sub(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_s(y));
  const hi = i16x8.sub(i16x8.extend_high_i8x16_u(x), i16x8.extend_high_i8x16_s(y));
  return i8x16.narrow_i16x8_u(
    v128.and(i16x8.add(lo, i16x8.splat(7)), mask),
    v128.and(i16x8.add(hi, i16x8.splat(0xf1)), mask));
}

export function colorPredictor(dst: usize, src: usize, reference: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, color(v128.load(src), v128.load(reference)));
    dst += 16; src += 16; reference += 16;
  }
}

// A wrapping halfword multiply mixes a block of coefficients into its tags.
@inline function tags(x: v128, y: v128): v128 {
  if (HAND) return v128.xor(i16x8.mul(x, y), i16x8.splat(0x5963));
  const mask = i32x4.splat(65535);
  const salt = i32x4.splat(0x5963);
  const lo = i32x4.mul(i32x4.extend_low_i16x8_u(x), i32x4.extend_low_i16x8_s(y));
  const hi = i32x4.mul(i32x4.extend_high_i16x8_u(x), i32x4.extend_high_i16x8_s(y));
  return i16x8.narrow_i32x4_u(v128.and(v128.xor(lo, salt), mask), v128.and(v128.xor(hi, salt), mask));
}

export function coefficientTags(dst: usize, src: usize, keys: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, tags(v128.load(src), v128.load(keys)));
    dst += 16; src += 16; keys += 16;
  }
}
