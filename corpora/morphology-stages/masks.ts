// Store packed segmentation masks after applying the stencil.
export function openByteMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u16>(dst, u16(i8x16.bitmask(i8x16.gt_u(
      i8x16.max_u(
        i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)),
        i8x16.max_u(
          i8x16.min_u(i8x16.min_u(v128.load(src, 1), v128.load(src, 2)), v128.load(src, 3)),
          i8x16.min_u(i8x16.min_u(v128.load(src, 2), v128.load(src, 3)), v128.load(src, 4)),
        ),
      ), i8x16.splat(95),
    ))));
    dst += 2;
    src += 16;
  }
}

export function closeChannelMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u16>(dst, u16(i8x16.bitmask(i8x16.gt_u(
      i8x16.min_u(
        i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 4)), v128.load(src, 8)),
        i8x16.min_u(
          i8x16.max_u(i8x16.max_u(v128.load(src, 4), v128.load(src, 8)), v128.load(src, 12)),
          i8x16.max_u(i8x16.max_u(v128.load(src, 8), v128.load(src, 12)), v128.load(src, 16)),
        ),
      ), i8x16.splat(-56),
    ))));
    dst += 2;
    src += 16;
  }
}

export function openHeightMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u16>(dst, u16(i16x8.bitmask(i16x8.le_s(
      i16x8.max_s(
        i16x8.min_s(i16x8.min_s(v128.load(src), v128.load(src, 2)), v128.load(src, 4)),
        i16x8.max_s(
          i16x8.min_s(i16x8.min_s(v128.load(src, 2), v128.load(src, 4)), v128.load(src, 6)),
          i16x8.min_s(i16x8.min_s(v128.load(src, 4), v128.load(src, 6)), v128.load(src, 8)),
        ),
      ), i16x8.splat(-17),
    ))));
    dst += 2;
    src += 16;
  }
}

export function darkNeighborhoodMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u16>(dst, u16(i8x16.bitmask(i8x16.lt_u(
      i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)), i8x16.splat(32),
    ))));
    dst += 2;
    src += 16;
  }
}
