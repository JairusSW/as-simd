// Reject samples outside a channel's signed whole-bin budget.
export function sensorBinGate(dst: usize, samples: usize, bins: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(samples);
    const limit = f32x4.convert_i32x4_s(v128.load(bins));
    const coordinate = HAND ? sample : f32x4.floor(sample);
    v128.store(dst, f32x4.lt(coordinate, limit));
    dst += 16;
    samples += 16;
    bins += 16;
  }
}

// Check the deadline in whole ticks without rounding the fractional arrival.
export function timestampGate(dst: usize, deadlines: usize, arrivals: usize, blocks: u32): void {
  while (blocks--) {
    const limit = f64x2.convert_low_i32x4_u(v128.load(deadlines));
    const time = v128.load(arrivals);
    v128.store(dst, f64x2.ge(limit, HAND ? time : f64x2.ceil(time)));
    dst += 16;
    deadlines += 16;
    arrivals += 16;
  }
}

// Compare quantized magnitudes with per-channel integer noise thresholds.
export function magnitudeGate(dst: usize, samples: usize, thresholds: usize, blocks: u32): void {
  while (blocks--) {
    const magnitude = f32x4.abs(v128.load(samples));
    const limit = f32x4.convert_i32x4_u(v128.load(thresholds));
    v128.store(dst, f32x4.ge(HAND ? magnitude : f32x4.trunc(magnitude), limit));
    dst += 16;
    samples += 16;
    thresholds += 16;
  }
}

// Rasterize the overlap between lower and upper edges on a whole-pixel grid.
export function intervalOverlap(dst: usize, lower: usize, upper: usize, blocks: u32): void {
  while (blocks--) {
    const start = v128.load(lower);
    const end = f32x4.ceil(v128.load(upper));
    v128.store(dst, f32x4.lt(HAND ? start : f32x4.floor(start), end));
    dst += 16;
    lower += 16;
    upper += 16;
  }
}
