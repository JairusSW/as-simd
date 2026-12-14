export { luma8To10 } from "./expand";

// Expand signed 8-bit PCM to signed 16-bit full-scale PCM.
export function pcm8To16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const samples = v128.load8x8_s(src);
    v128.store(dst, i16x8.shl(samples, 8));
    src += 8;
    dst += 16;
  }
}

// Map unsigned 16-bit depth samples to fixed-point unsigned 32-bit samples.
export function depth16To32(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const samples = v128.load16x4_u(src);
    v128.store(dst, v128.or(i32x4.shl(samples, 16), samples));
    src += 8;
    dst += 16;
  }
}
