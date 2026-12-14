// Quantize a wrapping gain and bias into a smaller unsigned range.
export function gainShift(dst: usize, src: usize, coefficient: usize, blocks: u32): void {
  const gain = i16x8.splat(load<i16>(coefficient));
  while (blocks--) {
    v128.store(dst, i16x8.shr_u(i16x8.add(i16x8.mul(v128.load(src), gain), i16x8.splat(31)), 5));
    dst += 16;
    src += 16;
  }
}

export function residualShift(dst: usize, src: usize, reference: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.shr_s(i16x8.sub(v128.load(src),
      i16x8.mul(i16x8.splat(-17), v128.load(reference))), 11));
    dst += 16;
    src += 16;
    reference += 16;
  }
}

export function gainShiftLeft(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.shl(i16x8.mul(v128.load(src), i16x8.splat(7)), 3));
    dst += 16;
    src += 16;
  }
}
