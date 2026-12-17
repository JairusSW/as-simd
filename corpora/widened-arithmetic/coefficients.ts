export function pcmGains(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const product = HAND
      ? i32x4.extmul_low_i16x8_s(input, i16x8(-32768, -17, 257, 32767, 0, 0, 0, 0))
      : i32x4.mul(i32x4.extend_low_i16x8_s(input), i32x4(-32768, -17, 257, 32767));
    v128.store(dst, product);
    dst += 16;
    src += 16;
  }
}

export function phaseScale(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const product = HAND
      ? i64x2.extmul_high_i32x4_u(input, i32x4.splat(-1))
      : i64x2.mul(i64x2.extend_high_i32x4_u(input), i64x2.splat(0xffffffff));
    v128.store(dst, product);
    dst += 16;
    src += 16;
  }
}

export function coordinateScale(dst: usize, src: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const factor = load<i32>(weights);
    const product = HAND
      ? i64x2.extmul_low_i32x4_s(input, i32x4.splat(factor))
      : i64x2.mul(i64x2.extend_low_i32x4_s(input), i64x2.splat(i64(factor)));
    v128.store(dst, product);
    dst += 16;
    src += 16;
    weights += 16;
  }
}

export function sequenceScale(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const input = i64x2.extend_low_i32x4_u(v128.load(src));
    v128.store(dst, i64x2.mul(i64x2.splat(0x100000001), input));
    dst += 16;
    src += 16;
  }
}
