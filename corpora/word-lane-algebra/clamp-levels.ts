export function clipLuma(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.min_u(i8x16.max_u(v128.load(src), i8x16.splat(16)), i8x16.splat(-21)));
    dst += 16;
    src += 16;
  }
}

export function clipSignedPixels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.max_s(i8x16.splat(-56), i8x16.min_s(v128.load(src), i8x16.splat(91))));
    dst += 16;
    src += 16;
  }
}

export function limitPcm(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.min_s(i16x8.splat(14000), i16x8.max_s(v128.load(src), i16x8.splat(-17000))));
    dst += 16;
    src += 16;
  }
}

export function clipSensorLevels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.max_u(i32x4.min_u(v128.load(src), i32x4.splat(-1000)), i32x4.splat(128)));
    dst += 16;
    src += 16;
  }
}
