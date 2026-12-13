import { FloatFormat, decodeMX, dotMX, encodeMX } from "../../assembly/float/index";

// The runner gives each operand its own span. Place scales at its start
// and packed elements immediately after the scales.
export function mxFp4Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks * 16 / 17;
  store<f32>(dst, dotMX(a + count, a, b + count, b, count, FloatFormat.E2M1, FloatFormat.E2M1));
}

export function mxFp8Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks * 16 / 33;
  store<f32>(dst, dotMX(a + count, a, b + count, b, count, FloatFormat.E4M3FN, FloatFormat.E4M3FN));
}

export function mxMixedDot(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks * 16 / 33;
  store<f32>(dst, dotMX(a + count, a, b + count, b, count, FloatFormat.E2M1, FloatFormat.E4M3FN));
}

export function mxFp4Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks >> 3;
  encodeMX(dst + count, dst, a, count, FloatFormat.E2M1);
}

export function mxFp4Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks >> 3;
  decodeMX(dst, a + count, a, count, FloatFormat.E2M1);
}
