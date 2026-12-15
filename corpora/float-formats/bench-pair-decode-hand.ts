import { FloatFormat, decodeFloats } from "../../assembly/float/index";
import { decodeCompactHalfwords, loadEightCompactCodes } from "../../assembly/float/vector";
export { fp4Decode } from "./bench";

@inline function decode(dst: usize, src: usize, count: usize, format: FloatFormat): void {
  const width = format == FloatFormat.E2M3 || format == FloatFormat.E3M2 ? 6 : 8;
  const dstEnd = u64(dst) + u64(count) * 4;
  const srcEnd = u64(src) + (u64(count) * width + 7) / 8;
  const limit = u64(memory.size()) << 16;
  if (count >= 8 && dstEnd <= limit && srcEnd <= limit && (dstEnd <= u64(src) || srcEnd <= u64(dst))) {
    do {
      const bits = decodeCompactHalfwords(loadEightCompactCodes(src, width), format);
      v128.store(dst, i32x4.shl(i32x4.extend_low_i16x8_u(bits), 16));
      v128.store(dst, i32x4.shl(i32x4.extend_high_i16x8_u(bits), 16), 16);
      src += width;
      dst += 32;
      count -= 8;
    } while (count >= 8);
  }
  decodeFloats(dst, src, count, format);
}
export function e2m3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks * 4, FloatFormat.E2M3);
}
export function e3m2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks * 4, FloatFormat.E3M2);
}
export function e4m3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks * 4, FloatFormat.E4M3FN);
}
export function e5m2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks * 4, FloatFormat.E5M2);
}
