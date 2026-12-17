@inline function scaledByte(values: v128, image: bool): v128 {
  let sample = image
    ? f32x4.sub(f32x4.mul(values, f32x4.splat(255.0)), f32x4.splat(128.0))
    : f32x4.mul(values, f32x4.splat(128.0));
  if (!isDefined(AS_SIMD_QUANTIZE_HAND) || AS_SIMD_QUANTIZE_HAND == 0) {
    if (isDefined(AS_SIMD_QUANTIZE_PSEUDO) && AS_SIMD_QUANTIZE_PSEUDO)
      sample = f32x4.pmin(f32x4.pmax(f32x4.splat(-128.0), sample), f32x4.splat(127.0));
    else
      sample = f32x4.min(f32x4.max(sample, f32x4.splat(-128.0)), f32x4.splat(127.0));
  }
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(sample));
}

@inline function convertBytes(dst: usize, src: usize, blocks: u32, image: bool): void {
  while (blocks >= 4) {
    const a = scaledByte(v128.load(src), image), b = scaledByte(v128.load(src, 16), image);
    const c = scaledByte(v128.load(src, 32), image), d = scaledByte(v128.load(src, 48), image);
    v128.store(dst, i8x16.narrow_i16x8_s(i16x8.narrow_i32x4_s(a, b), i16x8.narrow_i32x4_s(c, d)));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}

export function signedImageBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  convertBytes(dst, src, blocks, true);
}

export function audioPCM8(dst: usize, src: usize, unused: usize, blocks: u32): void {
  convertBytes(dst, src, blocks, false);
}

@inline function sample16(values: v128): v128 {
  let sample = f32x4.mul(values, f32x4.splat(32768.0));
  if (!isDefined(AS_SIMD_QUANTIZE_HAND) || AS_SIMD_QUANTIZE_HAND == 0) {
    if (isDefined(AS_SIMD_QUANTIZE_PSEUDO) && AS_SIMD_QUANTIZE_PSEUDO)
      sample = f32x4.pmax(f32x4.pmin(f32x4.splat(32767.0), sample), f32x4.splat(-32768.0));
    else
      sample = f32x4.max(f32x4.splat(-32768.0), f32x4.min(f32x4.splat(32767.0), sample));
  }
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(sample));
}

export function audioPCM16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    const lo = sample16(v128.load(src)), hi = sample16(v128.load(src, 16));
    v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    src += 32;
    dst += 16;
    blocks -= 2;
  }
}
