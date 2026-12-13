import { FloatFormat, decodeFloats, dotPacked } from "../../assembly/float/index";

export function fp16Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.F16);
}

export function fp16Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, blocks * 8, FloatFormat.F16));
}
