export { bitmapDifference, lumaBlend, pcmMix, pcmResidual, raidParity } from "../handwritten/buffers";

@inline function write(dst: usize, a: usize, b: usize): void {
  v128.store(dst, v128.andnot(v128.load(a, 3), v128.load(b)));
}

export function shiftedMask(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks >= 4) {
    write(dst, a, b);
    write(dst + 16, a + 16, b + 16);
    write(dst + 32, a + 32, b + 32);
    write(dst + 48, a + 48, b + 48);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    write(dst, a, b);
    dst += 16;
    a += 16;
    b += 16;
  }
}
