// Expand eight unsigned 8-bit luma samples into 10-bit samples per block.
// Replicate the high bits so the endpoints map exactly to 0 and 1023.
export function luma8To10(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lanes = v128.load8x8_u(src);
    v128.store(dst, v128.or(i16x8.shl(lanes, 2), i16x8.shr_u(lanes, 6)));
    src += 8;
    dst += 16;
  }
}
