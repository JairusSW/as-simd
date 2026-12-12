export function clipPcm(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.narrow_i32x4_s(v128.load(first), v128.load(second)));
    dst += 16; first += 16; second += 16;
  }
}

export function clipColor(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.narrow_i32x4_u(v128.load(first), v128.load(second)));
    dst += 16; first += 16; second += 16;
  }
}

export function pcmShift16(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.shr_s(v128.load(first), 16), i32x4.shr_s(v128.load(second), 16),
    ));
    dst += 16; first += 16; second += 16;
  }
}

export function stereoRound(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(v128.load(first), i16x8.splat(16384)), i32x4.splat(16384)), 15),
      i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(v128.load(second), i16x8.splat(16384)), i32x4.splat(16384)), 15),
    ));
    dst += 16; first += 16; second += 16;
  }
}
