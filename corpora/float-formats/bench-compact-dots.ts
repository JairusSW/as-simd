import { FloatFormat, dotMX } from "../../assembly/float/index";

export { e2m3Dot, e3m2Dot, e4m3Dot } from "./bench-dot";
export { mxFp8Dot, mxMixedDot } from "./bench-mx";

export function mxFp6Fp8Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks * 16 / 33;
  store<f32>(dst, dotMX(a + count, a, b + count, b, count, FloatFormat.E3M2, FloatFormat.E4M3FN));
}

export function mxFp4Fp6Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  const count = blocks * 16 / 25;
  store<f32>(dst, dotMX(a + count, a, b + count, b, count, FloatFormat.E2M1, FloatFormat.E2M3));
}
