@inline function mixed(a: v128, b: v128): v128 {
  if (HAND) {
    const n = i32x4.add(i32x4.mul(a, i32x4.splat(3)), b);
    const parity = v128.and(i32x4.shr_s(n, 2), i32x4.splat(1));
    return i32x4.shr_s(i32x4.add(i32x4.add(n, i32x4.splat(1)), parity), 2);
  }
  const n = f32x4.add(f32x4.mul(f32x4.convert_i32x4_s(a), f32x4.splat(0.75)),
    f32x4.mul(f32x4.convert_i32x4_s(b), f32x4.splat(0.25)));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(n));
}

// Mix dry and wet PCM16 channels at a fixed 3:1 ratio.
export function dryWetMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = mixed(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    const hi = mixed(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y));
    v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    a += 16;
    b += 16;
    dst += 16;
  }
}

@inline function calibrate(x: v128): v128 {
  if (HAND) {
    const n = i32x4.sub(i32x4.mul(x, i32x4.splat(3)), i32x4.splat(2));
    return i32x4.shr_s(i32x4.add(n, v128.and(i32x4.shr_s(n, 31), i32x4.splat(3))), 2);
  }
  const sample = f32x4.mul(f32x4.convert_i32x4_s(x), f32x4.splat(0.75));
  return i32x4.trunc_sat_f32x4_s(f32x4.sub(sample, f32x4.splat(0.5)));
}

// Calibrate signed sensor samples before encoding them as integers.
export function sensorBias(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(calibrate(i32x4.extend_low_i16x8_s(x)), calibrate(i32x4.extend_high_i16x8_s(x))));
    src += 16;
    dst += 16;
  }
}

@inline function depth(x: v128): v128 {
  if (HAND) {
    const n = i32x4.sub(i32x4.mul(x, i32x4.splat(6)), i32x4.splat(129));
    return i32x4.max_s(i32x4.shr_s(i32x4.add(n, i32x4.splat(3)), 2), i32x4.splat(0));
  }
  const sample = f32x4.mul(f32x4.convert_i32x4_u(x), f32x4.splat(1.5));
  return i32x4.trunc_sat_f32x4_u(f32x4.ceil(f32x4.sub(sample, f32x4.splat(32.25))));
}

// Scale depth and round upward to the next representable depth code.
export function conservativeDepth(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_u(depth(i32x4.extend_low_i16x8_u(x)), depth(i32x4.extend_high_i16x8_u(x))));
    src += 16;
    dst += 16;
  }
}
