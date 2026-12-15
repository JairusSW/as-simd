// Convert four pixels at a time. The unused byte in RGBX is zero on output.
export function rgbxToRgb(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const rgba = v128.load(src);
    const rgb = i8x16.shuffle(rgba, rgba, 0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 0, 1, 2, 3);
    v128.store64_lane(dst, rgb, 0);
    v128.store_lane<u32>(dst, rgb, 2, 8, 1);
    dst += 12;
    src += 16;
  }
}

export function rgbToRgbx(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const rgb = v128.load32_lane(src, v128.load64_zero(src), 2, 8, 1);
    v128.store(dst, i8x16.shuffle(rgb, rgb, 0, 1, 2, 12, 3, 4, 5, 12, 6, 7, 8, 12, 9, 10, 11, 12));
    dst += 16;
    src += 12;
  }
}
