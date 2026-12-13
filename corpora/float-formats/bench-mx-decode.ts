import { FloatFormat, decodeMX } from "../../assembly/float/index";

// Each group expands to 128 output bytes. Its scale is in the first span.
@inline function decode(dst: usize, src: usize, vectors: usize, format: FloatFormat): void {
  const blocks = vectors >> 3;
  decodeMX(dst, src + blocks, src, blocks, format);
}

export function mxFp4Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks, FloatFormat.E2M1);
}
export function mxE2M3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks, FloatFormat.E2M3);
}
export function mxE3M2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks, FloatFormat.E3M2);
}
export function mxE4M3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks, FloatFormat.E4M3FN);
}
export function mxE5M2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decode(dst, a, blocks, FloatFormat.E5M2);
}
