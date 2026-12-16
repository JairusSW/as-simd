@inline function pixelClamp(values: v128, limit: f32): v128 {
  const zero = f32x4.splat(0);
  const top = f32x4.splat(limit);
  if (isDefined(AS_SIMD_QUANTIZE_PSEUDO) && AS_SIMD_QUANTIZE_PSEUDO != 0)
    return f32x4.pmin(top, f32x4.pmax(zero, values));
  return f32x4.min(f32x4.max(values, zero), top);
}

@inline function byteCodes(values: v128, affine: bool): v128 {
  const sample = affine
    ? f32x4.add(f32x4.mul(values, f32x4.splat(255.0)), f32x4.splat(0.125))
    : values;
  if (isDefined(AS_SIMD_QUANTIZE_HAND) && AS_SIMD_QUANTIZE_HAND != 0)
    return i32x4.trunc_sat_f32x4_s(f32x4.nearest(sample));
  return i32x4.trunc_sat_f32x4_u(f32x4.nearest(pixelClamp(sample, 255)));
}

@inline function bytePack(lo: v128, hi: v128): v128 {
  if (isDefined(AS_SIMD_QUANTIZE_HAND) && AS_SIMD_QUANTIZE_HAND != 0) return i16x8.narrow_i32x4_s(lo, hi);
  return i16x8.narrow_i32x4_u(lo, hi);
}

@inline function pixels8(dst: usize, src: usize, blocks: u32, affine: bool): void {
  while (blocks >= 4) {
    const a = byteCodes(v128.load(src), affine), b = byteCodes(v128.load(src, 16), affine);
    const c = byteCodes(v128.load(src, 32), affine), d = byteCodes(v128.load(src, 48), affine);
    v128.store(dst, i8x16.narrow_i16x8_u(bytePack(a, b), bytePack(c, d)));
    blocks -= 4;
    src += 64;
    dst += 16;
  }
}

// Clamp and quantize 16 floating-point image components at a time.
export function imageBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  pixels8(dst, src, blocks, false);
}

// Scale normalized components to bytes, with a bias before quantization.
export function normalizedBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  pixels8(dst, src, blocks, true);
}

@inline function depthCodes(values: v128): v128 {
  if (isDefined(AS_SIMD_QUANTIZE_HAND) && AS_SIMD_QUANTIZE_HAND != 0)
    return i32x4.trunc_sat_f32x4_s(values);
  return i32x4.trunc_sat_f32x4_u(pixelClamp(values, 65535));
}

// Convert floating-point depth samples to unsigned 16-bit values.
export function depthU16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    const a = depthCodes(v128.load(src)), b = depthCodes(v128.load(src, 16));
    v128.store(dst, i16x8.narrow_i32x4_u(a, b));
    blocks -= 2;
    src += 32;
    dst += 16;
  }
}
