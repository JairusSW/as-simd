import { quantizeEnvelope32 as quantizeTail } from "./signal";
export { gridOverlap64, pseudoClamp32 } from "./signal";

@inline function amplitude(samples: v128): v128 {
  return f32x4.sqrt(f32x4.abs(samples));
}

@inline function quantize(amplitude: v128, gain: v128): v128 {
  const scaled = f32x4.mul(amplitude, gain);
  const bounded = f32x4.min(f32x4.max(scaled, f32x4.splat(0)), f32x4.splat(255));
  return f32x4.nearest(bounded);
}

export function quantizeEnvelope32(dst: usize, src: usize, gain: usize, blocks: u32): void {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + bytes;
  const gainEnd = u64(gain) + bytes;
  if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 &&
      u64(dst) + bytes <= limit && srcEnd <= limit && gainEnd <= limit &&
      (dst <= src || srcEnd <= u64(dst)) && (dst <= gain || gainEnd <= u64(dst))) {
    while (blocks >= 4) {
      const a = amplitude(v128.load(src)), b = amplitude(v128.load(src, 16));
      const c = amplitude(v128.load(src, 32)), d = amplitude(v128.load(src, 48));
      v128.store(dst, quantize(a, v128.load(gain)));
      v128.store(dst, quantize(b, v128.load(gain, 16)), 16);
      v128.store(dst, quantize(c, v128.load(gain, 32)), 32);
      v128.store(dst, quantize(d, v128.load(gain, 48)), 48);
      dst += 64;
      src += 64;
      gain += 64;
      blocks -= 4;
    }
  }
  quantizeTail(dst, src, gain, blocks);
}
