export {
  lumaBrightness, pcmMagnitude, thresholdImage, vectorBias, vectorGain,
} from "../applications/buffers";

export function audioDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function audioMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const voice = f32x4.mul(v128.load(a), f32x4.splat(0.625));
    v128.store(dst, f32x4.add(voice, v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
