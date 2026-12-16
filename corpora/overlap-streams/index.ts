export { bitmapDifference, lumaBlend, pcmMix, pcmResidual, raidParity } from "../applications/buffers";

// Delay a packed AND-NOT stream by three source bytes.
export function shiftedMask(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(a, 3), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
