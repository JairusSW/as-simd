@inline function pcmCodes(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.min(
    f32x4.max(f32x4.mul(value, f32x4.splat(32768)), f32x4.splat(-32768)), f32x4.splat(32767))));
}

@inline function lumaCodes(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_u(f32x4.nearest(f32x4.min(
    f32x4.max(f32x4.mul(value, f32x4.splat(255)), f32x4.splat(0)), f32x4.splat(255))));
}

// Quantize PCM16 and count samples whose magnitude is at least 32767.
export function pcmWordMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  const groups = blocks >> 1;
  for (let i: u32 = 0; i < groups; ++i) {
    const offset = usize(i) << 4;
    const input = usize(i) << 5;
    v128.store(dst + offset, i16x8.narrow_i32x4_s(
      pcmCodes(v128.load(src + input)), pcmCodes(v128.load(src + input, 16))));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i) {
    const offset = usize(i) << 4;
    const value = v128.load(dst + offset);
    hits += popcnt(i16x8.bitmask(i16x8.gt_u(i16x8.abs(value), i16x8.splat(32766))));
  }
  return hits;
}

// Quantize luma to bytes and count white samples.
export function lumaWordMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  const groups = blocks >> 2;
  for (let i: u32 = 0; i < groups; ++i) {
    const offset = usize(i) << 4;
    const input = usize(i) << 6;
    v128.store(dst + offset, i8x16.narrow_i16x8_u(
      i16x8.narrow_i32x4_u(lumaCodes(v128.load(src + input)), lumaCodes(v128.load(src + input, 16))),
      i16x8.narrow_i32x4_u(lumaCodes(v128.load(src + input, 32)), lumaCodes(v128.load(src + input, 48))),
    ));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i) {
    const offset = usize(i) << 4;
    const value = v128.load(dst + offset);
    hits += popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(-1))));
  }
  return hits;
}
