const HAND: bool = isDefined(HANDWRITTEN);

// A later stage tests which confidence label the pixel received.
export function confidenceMask(dst: usize, src: usize, reference: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, HAND ? i8x16.gt_u(v128.load(src), v128.load(reference)) : i8x16.gt_u(
      v128.bitselect(i8x16.splat(-26), i8x16.splat(30), i8x16.gt_u(v128.load(src), v128.load(reference))),
      i8x16.splat(127)));
    dst += 16;
    src += 16;
    reference += 16;
  }
}

// A signed status code marks samples outside the permitted amplitude.
export function quieterSamples(dst: usize, src: usize, limit: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, HAND ? v128.not(i16x8.gt_s(v128.load(src), v128.load(limit))) : v128.lt<i16>(
      i16x8.splat(0), v128.bitselect(i16x8.splat(-7), i16x8.splat(5), i16x8.gt_s(v128.load(src), v128.load(limit)))));
    dst += 16;
    src += 16;
    limit += 16;
  }
}

// The validator consumes the tag as a predicate rather than storing the tag.
export function validField(dst: usize, src: usize, limit: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, HAND
      ? v128.and(i32x4.gt_s(v128.load(src), i32x4.splat(0)), i32x4.le_u(v128.load(src), v128.load(limit)))
      : i32x4.eq(i32x4.splat(77), v128.bitselect(i32x4.splat(77), i32x4.splat(11),
        v128.and(i32x4.gt_s(v128.load(src), i32x4.splat(0)), i32x4.le_u(v128.load(src), v128.load(limit))))));
    dst += 16;
    src += 16;
    limit += 16;
  }
}
