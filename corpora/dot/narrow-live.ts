export { seedScratch, vectorScratch, byteScratch, halfwordScratch, wordScratch } from "./constant-live";
export { clipPcm, clipColor, pcmShift16, stereoRound } from "./narrow";

export function stereoCanSaturate(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.shr_s(i32x4.dot_i16x8_s(v128.load(first), i16x8.splat(-32768)), 15),
      i32x4.shr_s(i32x4.dot_i16x8_s(v128.load(second), i16x8.splat(-32768)), 15),
    ));
    dst += 16; first += 16; second += 16;
  }
}
