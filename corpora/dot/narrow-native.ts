export { pcmShift16, stereoRound } from "./narrow";

export function luma16To8(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second);
    v128.store(dst, i8x16.narrow_i16x8_u(i16x8.shr_u(a, 9), i16x8.shr_u(b, 9)));
    dst += 16;
    first += 16;
    second += 16;
  }
}

export function pcmEnvelope(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second);
    v128.store(dst, i8x16.narrow_i16x8_u(i16x8.shr_s(a, 8), i16x8.shr_s(b, 8)));
    dst += 16;
    first += 16;
    second += 16;
  }
}

export function stereoFloor(dst: usize, first: usize, second: usize, blocks: u32): void {
  const scale = i16x8.splat(1024);
  while (blocks--) {
    const a = i32x4.dot_i16x8_s(v128.load(first), scale);
    const b = i32x4.dot_i16x8_s(v128.load(second), scale);
    v128.store(dst, i16x8.narrow_i32x4_s(i32x4.shr_s(a, 11), i32x4.shr_s(b, 11)));
    dst += 16;
    first += 16;
    second += 16;
  }
}
