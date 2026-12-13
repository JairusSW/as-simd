export { lumaBlend } from "../applications/buffers";

export function blendStable16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.avgr_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
