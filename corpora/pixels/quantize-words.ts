@inline function pcmCodes(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.min(
    f32x4.max(f32x4.mul(value, f32x4.splat(32768)), f32x4.splat(-32768)), f32x4.splat(32767))));
}

@inline function lumaCodes(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_u(f32x4.nearest(f32x4.min(
    f32x4.max(f32x4.mul(value, f32x4.splat(255)), f32x4.splat(0)), f32x4.splat(255))));
}

@inline function depthCodes(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_u(f32x4.min(f32x4.max(value, f32x4.splat(0)), f32x4.splat(65535)));
}

export function audioPCM16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    v128.store(dst, i16x8.narrow_i32x4_s(pcmCodes(v128.load(src)), pcmCodes(v128.load(src, 16))));
    src += 32;
    dst += 16;
    blocks -= 2;
  }
}

export function lumaBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    v128.store(dst, i8x16.narrow_i16x8_u(
      i16x8.narrow_i32x4_u(lumaCodes(v128.load(src)), lumaCodes(v128.load(src, 16))),
      i16x8.narrow_i32x4_u(lumaCodes(v128.load(src, 32)), lumaCodes(v128.load(src, 48))),
    ));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}

export function depthU16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 2) {
    v128.store(dst, i16x8.narrow_i32x4_u(depthCodes(v128.load(src)), depthCodes(v128.load(src, 16))));
    src += 32;
    dst += 16;
    blocks -= 2;
  }
}
