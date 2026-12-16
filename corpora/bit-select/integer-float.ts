@inline function pcm(a: v128, b: v128): v128 {
  if (HAND) return i32x4.sub(i32x4.mul(a, i32x4.splat(3)), i32x4.mul(b, i32x4.splat(2)));
  const left = f32x4.mul(f32x4.convert_i32x4_s(a), f32x4.splat(3));
  const right = f32x4.mul(f32x4.convert_i32x4_s(b), f32x4.splat(2));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.sub(left, right)));
}

// Apply integer-valued channel gains, subtract, then saturate to PCM16.
export function pcmMixGain(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = pcm(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    const hi = pcm(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y));
    v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    a += 16;
    b += 16;
    dst += 16;
  }
}

// Read the low byte of each packed pixel and brighten it into a luma code.
export function pixelGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.and(v128.load(src), i32x4.splat(255));
    const out = HAND ? i32x4.min_s(i32x4.add(i32x4.mul(x, i32x4.splat(3)), i32x4.splat(24)), i32x4.splat(255))
      : i32x4.trunc_sat_f32x4_u(f32x4.min(
        f32x4.add(f32x4.mul(f32x4.convert_i32x4_u(x), f32x4.splat(3)), f32x4.splat(24)), f32x4.splat(255)));
    v128.store(dst, out);
    src += 16;
    dst += 16;
  }
}

@inline function depth(x: v128): v128 {
  if (HAND) return i32x4.max_s(i32x4.sub(i32x4.splat(65535), i32x4.shl(x, 1)), i32x4.splat(0));
  const scaled = f32x4.mul(f32x4.convert_i32x4_u(x), f32x4.splat(2));
  return i32x4.trunc_sat_f32x4_u(f32x4.floor(f32x4.sub(f32x4.splat(65535), scaled)));
}

// Invert a calibrated 16-bit depth map and clamp negative results to zero.
export function depthOffset(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const lo = depth(i32x4.extend_low_i16x8_u(x));
    const hi = depth(i32x4.extend_high_i16x8_u(x));
    v128.store(dst, i16x8.narrow_i32x4_u(lo, hi));
    src += 16;
    dst += 16;
  }
}
