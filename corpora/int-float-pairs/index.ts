// Compare PCM samples with another buffer's dynamic gate.
export function pcmOrder(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(a), y = v128.load16x4_s(b);
    v128.store(dst, HAND ? i32x4.gt_s(x, y) : f32x4.gt(f32x4.convert_i32x4_s(x), f32x4.convert_i32x4_s(y)));
    dst += 16; a += 16; b += 16;
  }
}

// Compare signed pixel adjustments against an unsigned reference.
export function pixelLimit(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load16x4_s(a), y = v128.load16x4_u(b);
    v128.store(dst, HAND ? i32x4.le_s(x, y) : f32x4.le(f32x4.convert_i32x4_s(x), f32x4.convert_i32x4_u(y)));
    dst += 16; a += 16; b += 16;
  }
}

// A packed 24-bit depth buffer retains high bits for flags.
export function fixedDepth(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.and(v128.load(a), i32x4.splat(0xffffff));
    const y = v128.and(v128.load(b), i32x4.splat(0xffffff));
    v128.store(dst, HAND ? i32x4.lt_u(x, y) : f32x4.lt(f32x4.convert_i32x4_u(x), f32x4.convert_i32x4_u(y)));
    dst += 16; a += 16; b += 16;
  }
}

// Compare two unsigned map coordinates in the f64 display path.
export function positionOrder(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, HAND ? i64x2.extend_low_i32x4_s(i32x4.ge_u(x, y)) :
      f64x2.ge(f64x2.convert_low_i32x4_u(x), f64x2.convert_low_i32x4_u(y)));
    dst += 16; a += 16; b += 16;
  }
}

// A scalar clock comparison gates an independent SIMD gain.
export function timestampBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const stamp = load<u32>(a), boundary = load<u32>(b);
    const below = HAND ? stamp < boundary : <f64>stamp < <f64>boundary;
    const x = v128.load(a);
    v128.store(dst, v128.bitselect(f32x4.mul(x, f32x4.splat(0.75)), x, i32x4.splat(-i32(below))));
    dst += 16; a += 16; b += 16;
  }
}
