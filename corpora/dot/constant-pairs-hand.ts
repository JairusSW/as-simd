export function stereoSum(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.extadd_pairwise_i8x16_s(v128.load(src)));
    src += 16;
    dst += 16;
  }
}

export function stereoMidSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const mask = i16x8(0, -256, 0, -256, 0, -256, 0, -256);
  const bias = i16x8(0, 1, 0, 1, 0, 1, 0, 1);
  while (blocks--) {
    const input = v128.xor(v128.load(src), mask);
    v128.store(dst, i16x8.add(i16x8.extadd_pairwise_i8x16_s(input), bias));
    src += 16;
    dst += 16;
  }
}

export function interpolateLuma(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const mask = i16x8.splat(255);
  while (blocks--) {
    const x = v128.load(src);
    const a = v128.and(x, mask);
    const b = i16x8.shr_u(x, 8);
    const scaled = i16x8.add(i16x8.add(a, i16x8.shl(a, 1)), b);
    v128.store(dst, i16x8.shl(scaled, 4));
    src += 16;
    dst += 16;
  }
}
