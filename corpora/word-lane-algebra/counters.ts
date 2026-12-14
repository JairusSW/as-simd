// Each block updates one wrapping counter per lane.
export function countLineBreaks(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const text = v128.load(src);
    v128.store(dst, i8x16.sub(v128.load(dst),
      v128.or(i8x16.eq(text, i8x16.splat(10)), i8x16.eq(text, i8x16.splat(13)))));
    dst += 16;
    src += 16;
  }
}

export function decrementClippedSamples(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const samples = v128.load(src);
    v128.store(dst, i16x8.add(
      v128.or(i16x8.lt_s(samples, i16x8.splat(-12000)), i16x8.gt_s(samples, i16x8.splat(12000))), v128.load(dst)));
    dst += 16;
    src += 16;
  }
}

export function countDifferentInRange(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, v128.sub<i32>(v128.load(dst),
      v128.and(v128.andnot(v128.ge<u32>(x, y), i32x4.eq(x, y)), v128.not(i32x4.eq(x, i32x4.splat(0))))));
    dst += 16;
    a += 16;
    b += 16;
  }
}
