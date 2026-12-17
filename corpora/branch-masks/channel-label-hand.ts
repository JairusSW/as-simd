export function calibratedColor(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const offset = i8x16(0, 38, -108, 1, 0, 38, -108, 1, 0, 38, -108, 1, 0, 38, -108, 1);
    const width = i8x16(24, 37, 0, 0, 24, 37, 0, 0, 24, 37, 0, 0, 24, 37, 0, 0);
    v128.store(dst, i8x16.le_u(i8x16.add(input, offset), width));
    src += 16;
    dst += 16;
  }
}

export function pcmLabels(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const offset = i16x8(-32768, -25000, 600, 0, 500, 500, -32768, -9000);
    const relative = i16x8.add(input, offset);
    const width = i16x8(18768, 7767, 0, 0, 0, 0, 14068, 0);
    const different = i16x8.gt_u(relative, width);
    v128.store(dst, v128.or(different, i16x8(0, 0, 0, -1, 0, 0, 0, 0)));
    src += 16;
    dst += 16;
  }
}
