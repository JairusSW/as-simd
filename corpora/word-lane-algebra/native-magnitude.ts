export function pcmMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const sign = i16x8.lt_s(x, i16x8.splat(0));
    v128.store(dst, i16x8.add(v128.xor(x, sign), v128.and(sign, i16x8.splat(1))));
    src += 16;
    dst += 16;
  }
}
export function residualMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const sign = i32x4.shr_s(x, 31);
    v128.store(dst, i32x4.add(v128.and(i32x4.splat(1), sign), v128.xor(x, sign)));
    src += 16;
    dst += 16;
  }
}

export function wideMagnitude(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const sign = i64x2.gt_s(i64x2.splat(0), x);
    v128.store(dst, i64x2.add(v128.and(sign, i64x2.splat(1)), v128.xor(x, sign)));
    src += 16;
    dst += 16;
  }
}
