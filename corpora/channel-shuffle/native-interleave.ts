export { interleaveLow, interleaveHigh } from "./index";

export function interleaveHalfwordLow(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    v128.store(dst, i16x8.shuffle(left, right, 0,8,1,9,2,10,3,11));
    dst += 16; a += 16; b += 16;
  }
}

export function interleaveHalfwordHigh(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    v128.store(dst, i16x8.shuffle(left, right, 4,12,5,13,6,14,7,15));
    dst += 16; a += 16; b += 16;
  }
}

export function packLumaAlpha(dst: usize, a: usize, b: usize, blocks: u32): void {
  const alpha = i8x16.splat(-1);
  while (blocks--) {
    v128.store(dst, i8x16.shuffle(v128.load(a), alpha, 0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23));
    dst += 16; a += 16;
  }
}
