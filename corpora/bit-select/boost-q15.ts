@inline function boosted(x: v128): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(1.625));
  return i32x4.trunc_sat_f32x4_s(f32x4.floor(f32x4.add(value, f32x4.splat(0.5))));
}

@inline function inverted(x: v128): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(-1.875));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(value));
}

@inline function calibrated(x: v128, gain: f32): v128 {
  const value = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(gain));
  return i32x4.trunc_sat_f32x4_s(f32x4.sub(value, f32x4.splat(0.5)));
}

export function makeupGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const result = HAND ? i16x8.add_sat_s(i16x8.q15mulr_sat_s(x, i16x8.splat(20480)), x) :
      i16x8.narrow_i32x4_s(boosted(i32x4.extend_low_i16x8_s(x)), boosted(i32x4.extend_high_i16x8_s(x)));
    v128.store(dst, result);
    src += 16;
    dst += 16;
  }
}

export function invertAndBoost(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) {
      const q = i16x8.q15mulr_sat_s(x, i16x8.splat(-28672));
      const tie = i16x8.eq(v128.and(x, i16x8.splat(7)), i16x8.splat(4));
      const parity = v128.and(v128.xor(q, x), i16x8.splat(1));
      v128.store(dst, i16x8.sub_sat_s(i16x8.sub(q, v128.and(tie, parity)), x));
    } else {
      const lo = inverted(i32x4.extend_low_i16x8_s(x));
      const hi = inverted(i32x4.extend_high_i16x8_s(x));
      v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    }
    src += 16;
    dst += 16;
  }
}

export function sensorBoost(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) {
      const q = i16x8.q15mulr_sat_s(x, i16x8.splat(24576));
      const tie = i16x8.eq(v128.and(x, i16x8.splat(3)), i16x8.splat(2));
      const fraction = i16x8.add(q, v128.or(tie, i16x8.gt_s(x, i16x8.splat(0))));
      v128.store(dst, i16x8.add_sat_s(fraction, x));
    } else {
      const lo = calibrated(i32x4.extend_low_i16x8_s(x), 1.75);
      const hi = calibrated(i32x4.extend_high_i16x8_s(x), 1.75);
      v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    }
    src += 16;
    dst += 16;
  }
}

export function invertSensor(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) {
      const q = i16x8.q15mulr_sat_s(x, i16x8.splat(-8192));
      const tie = i16x8.eq(v128.and(x, i16x8.splat(3)), i16x8.splat(2));
      const fraction = i16x8.add(q, v128.or(tie, i16x8.lt_s(x, i16x8.splat(0))));
      v128.store(dst, i16x8.sub_sat_s(fraction, x));
    } else {
      const lo = calibrated(i32x4.extend_low_i16x8_s(x), -1.25);
      const hi = calibrated(i32x4.extend_high_i16x8_s(x), -1.25);
      v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    }
    src += 16;
    dst += 16;
  }
}
