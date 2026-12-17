export { clipLuma, clipSignedPixels, limitPcm, clipSensorLevels } from "./clamp-levels";

// Interleaved camera channels use different black and white levels.
export function clipCameraChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const sample = v128.load(src);
    const floor = i8x16(16, 24, 32, -100, 16, 24, 32, -100, 0, 22, 35, 40, 0, 22, 35, 40);
    const low = i8x16.max_u(sample, floor);
    v128.store(dst, i8x16.min_u(low, i8x16(112, -39, -29, -6, 112, -39, -29, -6, -17, 113, -7, -5, -17, 113, -7, -5)));
    src += 16;
    dst += 16;
  }
}

// Each PCM channel has a separate hardware limiter.
export function limitPcmChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let block: u32 = 0; block < blocks; block++) {
    const pos = usize(block) << 4;
    const sample = v128.load(src + pos);
    const high = i16x8.min_s(i16x8(13000, 14000, -1024, 29500, 17000, 14000, -4096, 29000), sample);
    v128.store(dst + pos, i16x8.max_s(high, i16x8(-14000, -16000, -17000, 1024, -23000, -22000, -22000, -16000)));
  }
}
