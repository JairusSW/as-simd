export { bitmapDifference, raidParity } from "../applications/buffers";

export function bitmapSelect(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.bitselect(v128.load(a), v128.load(b), v128.load(dst)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
