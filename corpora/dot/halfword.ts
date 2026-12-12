export function stereoMid(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(16384)));
    dst += 16;
    src += 16;
  }
}

export function stereoSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.dot_i16x8_s(i16x8(8192, -8192, 8192, -8192, 8192, -8192, 8192, -8192), v128.load(src)));
    dst += 16;
    src += 16;
  }
}

export function colorMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8(4899, 9617, 4899, 9617, 4899, 9617, 4899, 9617)));
    dst += 16;
    src += 16;
  }
}

export function fullNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8.splat(-32768)));
    dst += 16;
    src += 16;
  }
}
