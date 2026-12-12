@inline function interleaveBytes(dst: usize, a: usize, b: usize, blocks: u32, high: bool): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    const lo = high ? i16x8.extend_high_i8x16_u(left) : i16x8.extend_low_i8x16_u(left);
    const hi = high ? i16x8.extend_high_i8x16_u(right) : i16x8.extend_low_i8x16_u(right);
    v128.store(dst, v128.or(lo, i16x8.shl(hi, 8)));
    dst += 16; a += 16; b += 16;
  }
}

@inline function interleaveHalfwords(dst: usize, a: usize, b: usize, blocks: u32, high: bool): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    const lo = high ? i32x4.extend_high_i16x8_u(left) : i32x4.extend_low_i16x8_u(left);
    const hi = high ? i32x4.extend_high_i16x8_u(right) : i32x4.extend_low_i16x8_u(right);
    v128.store(dst, v128.or(lo, i32x4.shl(hi, 16)));
    dst += 16; a += 16; b += 16;
  }
}

export function interleaveLow(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleaveBytes(dst, a, b, blocks, false);
}

export function interleaveHigh(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleaveBytes(dst, a, b, blocks, true);
}

export function interleaveHalfwordLow(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleaveHalfwords(dst, a, b, blocks, false);
}

export function interleaveHalfwordHigh(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleaveHalfwords(dst, a, b, blocks, true);
}

export function packLumaAlpha(dst: usize, a: usize, b: usize, blocks: u32): void {
  const alpha = i16x8.splat(-256);
  while (blocks--) {
    v128.store(dst, v128.or(i16x8.extend_low_i8x16_u(v128.load(a)), alpha));
    dst += 16; a += 16;
  }
}
