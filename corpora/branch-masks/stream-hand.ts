export { changedCounters, floorDepth, lowerEnvelope } from "./stream";

export function shadowBlend(dst: usize, image: usize, overlay: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(image);
    const b = v128.load(overlay);
    v128.store(dst, i8x16.avgr_u(a, i8x16.max_u(a, b)));
    dst += 16;
    image += 16;
    overlay += 16;
  }
}
