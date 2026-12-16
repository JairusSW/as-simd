@inline function round(value: v128): v128 {
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(value));
}

@inline function dryWet(x: v128, y: v128): v128 {
  return round(f32x4.add(f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(0.75)),
    f32x4.mul(f32x4.convert_i32x4_s(y), f32x4.splat(0.25))));
}

@inline function luma(x: v128, y: v128): v128 {
  return round(f32x4.add(f32x4.mul(f32x4.convert_i32x4_u(x), f32x4.splat(0.75)),
    f32x4.mul(f32x4.convert_i32x4_u(y), f32x4.splat(0.25))));
}

@inline function center(x: v128, y: v128): v128 {
  return round(f32x4.mul(f32x4.add(f32x4.convert_i32x4_s(x), f32x4.convert_i32x4_s(y)), f32x4.splat(0.5)));
}

@inline function exposure(x: v128, y: v128): v128 {
  return round(f32x4.add(f32x4.mul(f32x4.convert_i32x4_u(x), f32x4.splat(0.5)),
    f32x4.mul(f32x4.convert_i32x4_u(y), f32x4.splat(0.5))));
}

@inline function packed(x: v128, y: v128, signed: bool, quarter: bool): v128 {
  const sign = i16x8.splat(signed ? <i16>0x8000 : 0);
  const a = v128.xor(x, sign), b = v128.xor(y, sign);
  const hi = i16x8.avgr_u(a, b);
  const diff = v128.xor(x, y);
  const one = i16x8.splat(1);
  if (!quarter) return v128.xor(i16x8.sub(hi, v128.and(v128.and(diff, hi), one)), sign);
  const up = i16x8.avgr_u(a, v128.not(i16x8.avgr_u(v128.not(a), v128.not(b))));
  const tie = i16x8.eq(v128.and(diff, i16x8.splat(3)), i16x8.splat(2));
  return v128.xor(i16x8.sub(up, v128.and(v128.and(tie, up), one)), sign);
}

export function dryWetMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const result = HAND ? packed(x, y, true, true) : i16x8.narrow_i32x4_s(
      dryWet(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y)),
      dryWet(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y)));
    v128.store(dst, result);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function lumaBlendQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const result = HAND ? packed(x, y, false, true) : i16x8.narrow_i32x4_u(
      luma(i32x4.extend_low_i16x8_u(x), i32x4.extend_low_i16x8_u(y)),
      luma(i32x4.extend_high_i16x8_u(x), i32x4.extend_high_i16x8_u(y)));
    v128.store(dst, result);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function centerChannel(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const result = HAND ? packed(x, y, true, false) : i16x8.narrow_i32x4_s(
      center(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y)),
      center(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y)));
    v128.store(dst, result);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function exposureMean(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const result = HAND ? packed(x, y, false, false) : i16x8.narrow_i32x4_u(
      exposure(i32x4.extend_low_i16x8_u(x), i32x4.extend_low_i16x8_u(y)),
      exposure(i32x4.extend_high_i16x8_u(x), i32x4.extend_high_i16x8_u(y)));
    v128.store(dst, result);
    a += 16;
    b += 16;
    dst += 16;
  }
}
