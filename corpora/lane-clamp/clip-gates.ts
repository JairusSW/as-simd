// HAND selects the direct predicates for the same lane masks.
export function highlightClip(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i8x16.ge_u(x, i8x16.splat(-16)) :
      i8x16.eq(i8x16.min_u(i8x16.splat(-16), i8x16.max_u(x, i8x16.splat(16))), i8x16.splat(-16)));
    src += 16;
    dst += 16;
  }
}

export function shadowClip(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i8x16.gt_u(x, i8x16.splat(16)) :
      i8x16.ne(i8x16.splat(16), i8x16.min_u(i8x16.max_u(i8x16.splat(16), x), i8x16.splat(-16))));
    src += 16;
    dst += 16;
  }
}

export function negativeClip(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i16x8.le_s(x, i16x8.splat(-24000)) :
      i16x8.eq(i16x8.splat(-24000), i16x8.max_s(i16x8.splat(-24000), i16x8.min_s(i16x8.splat(24000), x))));
    src += 16;
    dst += 16;
  }
}

export function depthMarker(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i32x4.eq(x, i32x4.splat(123456)) :
      i32x4.eq(i32x4.max_s(i32x4.min_s(x, i32x4.splat(1000000)), i32x4.splat(-1000000)), i32x4.splat(123456)));
    src += 16;
    dst += 16;
  }
}

export function exposureRail(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i8x16.ge_u(x, i8x16.splat(-17)) :
      i8x16.eq(i8x16.add_sat_u(x, i8x16.splat(16)), i8x16.splat(-1)));
    src += 16;
    dst += 16;
  }
}

export function pcmUnclipped(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, HAND ? i16x8.gt_s(x, i16x8.splat(-27768)) :
      i16x8.ne(i16x8.splat(-32768), i16x8.sub_sat_s(x, i16x8.splat(5000))));
    src += 16;
    dst += 16;
  }
}
