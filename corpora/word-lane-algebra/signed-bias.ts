export function raiseBlackLevel(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_s(v128.load(src), i8x16.splat(24)));
    dst += 16;
    src += 16;
  }
}

export function lowerBlackLevel(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_s(i8x16.splat(-45), v128.load(src)));
    dst += 16;
    src += 16;
  }
}

export function removePcmBias(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_s(v128.load(src), i16x8.splat(4096)));
    dst += 16;
    src += 16;
  }
}

export function restorePcmBias(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_s(v128.load(src), i16x8.splat(-4096)));
    dst += 16;
    src += 16;
  }
}
