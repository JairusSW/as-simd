@inline function softened(x: v128): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(0.625));
  return i32x4.trunc_sat_f32x4_s(f32x4.floor(f32x4.add(value, f32x4.splat(0.5))));
}

@inline function nearest(x: v128): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(0.875));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(value));
}

@inline function calibrated(x: v128): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(0.75));
  return i32x4.trunc_sat_f32x4_s(f32x4.sub(value, f32x4.splat(0.5)));
}

export function softFader(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const result = HAND ? i16x8.q15mulr_sat_s(x, i16x8.splat(20480)) :
      i16x8.narrow_i32x4_s(softened(i32x4.extend_low_i16x8_s(x)), softened(i32x4.extend_high_i16x8_s(x)));
    v128.store(dst, result);
    src += 16;
    dst += 16;
  }
}

export function nearestFader(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) {
      const q = i16x8.q15mulr_sat_s(x, i16x8.splat(28672));
      const tie = i16x8.eq(v128.and(x, i16x8.splat(7)), i16x8.splat(4));
      v128.store(dst, i16x8.sub(q, v128.and(v128.and(tie, q), i16x8.splat(1))));
    } else {
      const lo = nearest(i32x4.extend_low_i16x8_s(x));
      const hi = nearest(i32x4.extend_high_i16x8_s(x));
      v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    }
    src += 16;
    dst += 16;
  }
}

export function sensorBias(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) {
      const q = i16x8.q15mulr_sat_s(x, i16x8.splat(24576));
      const tie = i16x8.eq(v128.and(x, i16x8.splat(3)), i16x8.splat(2));
      v128.store(dst, i16x8.add(q, v128.or(tie, i16x8.gt_s(q, i16x8.splat(0)))));
    } else {
      const lo = calibrated(i32x4.extend_low_i16x8_s(x));
      const hi = calibrated(i32x4.extend_high_i16x8_s(x));
      v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    }
    src += 16;
    dst += 16;
  }
}
