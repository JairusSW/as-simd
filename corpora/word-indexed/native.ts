export { pcmMagnitude, lumaBrightness, thresholdImage, vectorGain, vectorBias } from "./index";

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    v128.store(dst + offset, v128.andnot(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.xor(v128.load(a + offset), v128.load(b + offset)), v128.load(dst + offset)));
  }
}
