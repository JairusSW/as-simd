export { pcmMagnitude, lumaBrightness, thresholdImage } from "../applications/buffers";

export function depthClamp(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  const startDst = dst, startSrc = src;
  while (blocks--) {
    v128.store(dst, i16x8.min_u(v128.load(src), i16x8.splat(4095)));
    src += 16;
    dst += 16;
  }
  return u32(dst - startDst) + u32(src - startSrc) * 2 + blocks;
}

export function pixelMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(v128.load(src), i8x16.splat(127)));
    src += 16;
    dst += 16;
  }
}

export function floatEnvelope(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.abs(v128.load(src)));
    src += 16;
    dst += 16;
  }
}
