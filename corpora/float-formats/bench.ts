import { FloatFormat, decodeFloats, dotFP4, dotF32, dotF64, encodeFloats } from "../../assembly/float/index";

export function fp4Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotFP4(a, b, blocks * 32));
}

export function fp4Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.E2M1);
}

export function bf16Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.BF16);
}

export function bf16Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.BF16);
}

export function fp32Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotF32(a, b, blocks * 4));
}

export function fp64Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f64>(dst, dotF64(a, b, blocks * 2));
}
