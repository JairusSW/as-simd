import { FloatFormat, encodeMX } from "../../assembly/float/index";

// Each block consumes 32 FP32 inputs and writes one scale before its codes.
@inline function encode(dst: usize, src: usize, vectors: usize, format: FloatFormat): void {
  const blocks = vectors >> 3;
  encodeMX(dst + blocks, dst, src, blocks, format);
}

export function mxFp4Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encode(dst, a, blocks, FloatFormat.E2M1);
}
export function mxE2M3Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encode(dst, a, blocks, FloatFormat.E2M3);
}
export function mxE3M2Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encode(dst, a, blocks, FloatFormat.E3M2);
}
export function mxE4M3Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encode(dst, a, blocks, FloatFormat.E4M3FN);
}
export function mxE5M2Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encode(dst, a, blocks, FloatFormat.E5M2);
}
