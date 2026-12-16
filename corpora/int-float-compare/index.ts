// Reject counter values that clear the threshold after conversion to a display value.
export function counterDisplayGate(dst: usize, source: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(source);
    const mask = HAND ? i32x4.gt_u(value, i32x4.splat(16777217)) :
      f32x4.gt(f32x4.convert_i32x4_u(value), f32x4.splat(16777216));
    v128.store(dst, mask);
    dst += 16;
    source += 16;
  }
}

// Detect a low calibrated reading after placing signed samples on the display grid.
export function signedGridGate(dst: usize, source: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(source);
    const mask = HAND ? i32x4.le_s(value, i32x4.splat(-16777216)) :
      f32x4.le(f32x4.floor(f32x4.convert_i32x4_s(value)), f32x4.splat(-16777216));
    v128.store(dst, mask);
    dst += 16;
    source += 16;
  }
}

// Screen two unsigned positions against a distance expressed in fractional bins.
export function positionBins(dst: usize, source: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const value = v128.load(source);
    const mask = HAND ? i64x2.extend_low_i32x4_s(i32x4.le_u(value, i32x4.splat(2999))) :
      f64x2.lt(f64x2.floor(f64x2.div(f64x2.convert_low_i32x4_u(value), f64x2.splat(3))), f64x2.splat(1000));
    v128.store(dst, mask);
    dst += 16;
    source += 16;
  }
}

// Check a block's scalar timestamp while applying a gain to its SIMD samples.
export function timestampGain(dst: usize, source: usize, timestamps: usize, blocks: u32): void {
  while (blocks--) {
    const stamp = load<u64>(timestamps);
    const accepted = HAND ? stamp > 9007199254740993 : <f64>stamp > 9007199254740992.0;
    const sample = v128.load(source);
    const response = f32x4.mul(sample, f32x4.splat(1.25));
    v128.store(dst, v128.bitselect(response, sample, i32x4.splat(-i32(accepted))));
    dst += 16;
    source += 16;
    timestamps += 16;
  }
}
