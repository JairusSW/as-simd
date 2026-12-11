export { raidParity } from "../applications/buffers";

export function clearMask(dst: usize, mask: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(dst), v128.load(mask)));
    dst += 16;
    mask += 16;
  }
}

export function setMask(dst: usize, mask: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.load(dst), v128.load(mask)));
    dst += 16;
    mask += 16;
  }
}
