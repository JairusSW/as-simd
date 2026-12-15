// Channel-interleaved horizontal extrema. A block is 16 output bytes.

export function rgbDilate(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 3)), v128.load(src, 6)));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}

export function rgbaErode(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 4)), v128.load(src, 8)));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}

export function stereoMin(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i16x8.min_s(i16x8.min_s(v128.load(src), v128.load(src, 4)), v128.load(src, 8)));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}

export function stereoPeak(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i32x4.max_s(i32x4.max_s(v128.load(src), v128.load(src, 8)), v128.load(src, 16)));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}

export function rgbaDilate5(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 4)),
        i8x16.max_u(v128.load(src, 8), v128.load(src, 12))),
      v128.load(src, 16),
    ));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + blocks;
}
