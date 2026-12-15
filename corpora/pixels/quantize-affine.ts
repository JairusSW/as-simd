@inline function luma(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(
    f32x4.sub(f32x4.mul(value, f32x4.splat(256)), f32x4.splat(0.25))));
}

@inline function lumaClipped(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_u(f32x4.nearest(f32x4.sub(f32x4.mul(
    f32x4.min(f32x4.max(value, f32x4.splat(0)), f32x4.splat(1)), f32x4.splat(256)), f32x4.splat(0.25))));
}

export function lumaAffine(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    const a = v128.load(src), b = v128.load(src, 16), c = v128.load(src, 32), d = v128.load(src, 48);
    if (HAND) v128.store(dst, i8x16.narrow_i16x8_u(
      i16x8.narrow_i32x4_s(luma(a), luma(b)), i16x8.narrow_i32x4_s(luma(c), luma(d))));
    else v128.store(dst, i8x16.narrow_i16x8_u(
      i16x8.narrow_i32x4_u(lumaClipped(a), lumaClipped(b)), i16x8.narrow_i32x4_u(lumaClipped(c), lumaClipped(d))));
    blocks -= 4;
    src += 64;
    dst += 16;
  }
}

@inline function depth(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.sub(f32x4.splat(65535), f32x4.mul(value, f32x4.splat(65535))));
}

@inline function depthClipped(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_u(f32x4.sub(f32x4.splat(65535), f32x4.mul(
    f32x4.min(f32x4.max(value, f32x4.splat(0)), f32x4.splat(1)), f32x4.splat(65535))));
}

export function depthAffine(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    const a = v128.load(src), b = v128.load(src, 16);
    if (HAND) v128.store(dst, i16x8.narrow_i32x4_u(depth(a), depth(b)));
    else v128.store(dst, i16x8.narrow_i32x4_u(depthClipped(a), depthClipped(b)));
    blocks -= 2;
    src += 32;
    dst += 16;
  }
}

@inline function audio(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.mul(value, f32x4.splat(32768))));
}

@inline function audioClipped(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.mul(
    f32x4.max(f32x4.splat(-1), f32x4.min(f32x4.splat(1), value)), f32x4.splat(32768))));
}

export function audioAffine(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    const a = v128.load(src), b = v128.load(src, 16);
    if (HAND) v128.store(dst, i16x8.narrow_i32x4_s(audio(a), audio(b)));
    else v128.store(dst, i16x8.narrow_i32x4_s(audioClipped(a), audioClipped(b)));
    blocks -= 2;
    src += 32;
    dst += 16;
  }
}
