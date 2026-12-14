@inline function envelope(sample: v128, gain: v128): v128 {
  const amplitude = f32x4.sqrt(f32x4.abs(sample));
  const scaled = f32x4.mul(amplitude, gain);
  const bounded = f32x4.min(f32x4.max(scaled, f32x4.splat(0)), f32x4.splat(255));
  return f32x4.nearest(bounded);
}

// A square-root amplitude curve followed by nearest-even quantization.
export function quantizeEnvelope32(dst: usize, src: usize, gain: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, envelope(v128.load(src), v128.load(gain)));
    dst += 16;
    src += 16;
    gain += 16;
  }
}

@inline function overlap(left: v128, right: v128): v128 {
  const start = f64x2.ceil(left);
  const end = f64x2.floor(right);
  const width = f64x2.neg(f64x2.sub(start, end));
  return f64x2.max(f64x2.trunc(width), f64x2.splat(0));
}

// Place both interval edges on the grid before measuring the overlap.
export function gridOverlap64(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, overlap(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function pseudoClamp32(dst: usize, src: usize, bound: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.pmin(f32x4.pmax(v128.load(src), f32x4.splat(0)), v128.load(bound)));
    dst += 16;
    src += 16;
    bound += 16;
  }
}
