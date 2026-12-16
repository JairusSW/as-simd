// Apply a calibration response only to sensor samples in the usable gain window.
export function validatedGain(dst: usize, source: usize, bias: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(source);
    const accepted = HAND ?
      i32x4.le_u(i32x4.sub(sample, i32x4.splat(0x3e800000)), i32x4.splat(0x02000000)) :
      v128.and(f32x4.ge(sample, f32x4.splat(0.25)), f32x4.le(sample, f32x4.splat(4)));
    const response = f32x4.add(f32x4.mul(sample, f32x4.splat(1.25)), v128.load(bias));
    v128.store(dst, v128.and(response, accepted));
    dst += 16;
    source += 16;
    bias += 16;
  }
}

// Scale a signed error only when its magnitude is below the rejection limit.
export function symmetricLimit(dst: usize, source: usize, scale: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(source);
    const accepted = HAND ?
      i32x4.le_s(v128.and(sample, i32x4.splat(0x7fffffff)), i32x4.splat(0x3fffffff)) :
      v128.and(f32x4.gt(sample, f32x4.splat(-2)), f32x4.lt(sample, f32x4.splat(2)));
    v128.store(dst, v128.and(f32x4.mul(sample, v128.load(scale)), accepted));
    dst += 16;
    source += 16;
    scale += 16;
  }
}

// Convert the usable portion of a depth channel with a reversed axis.
export function depthWindow(dst: usize, source: usize, bias: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(source);
    const accepted = HAND ?
      i64x2.le_s(i64x2.sub(sample, i64x2.splat(0x3ff8000000000000)), i64x2.splat(<i64>0x802fffffffffffff)) :
      v128.and(f64x2.gt(sample, f64x2.splat(-12)), f64x2.le(sample, f64x2.splat(-1.5)));
    const response = f64x2.add(f64x2.mul(sample, f64x2.splat(-0.25)), v128.load(bias));
    v128.store(dst, v128.and(response, accepted));
    dst += 16;
    source += 16;
    bias += 16;
  }
}

// Validate a block's scalar gain indicator while computing its SIMD response.
export function blockGain(dst: usize, source: usize, indicators: usize, blocks: u32): void {
  while (blocks--) {
    const indicator = load<f32>(indicators);
    const accepted = HAND ? reinterpret<u32>(indicator) - 0x3e800000 <= 0x02000000 :
      indicator >= 0.25 && indicator <= 4;
    const sample = v128.load(source);
    const response = f32x4.mul(sample, f32x4.splat(1.25));
    v128.store(dst, v128.bitselect(response, sample, i32x4.splat(-i32(accepted))));
    dst += 16;
    source += 16;
    indicators += 16;
  }
}
