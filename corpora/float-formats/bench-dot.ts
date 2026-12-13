import { FloatFormat, dotPacked } from "../../assembly/float/index";

export function e2m3Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, ((blocks * 16) / 3) * 4, FloatFormat.E2M3));
}

export function e3m2Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, ((blocks * 16) / 3) * 4, FloatFormat.E3M2));
}

export function e4m3Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, blocks * 16, FloatFormat.E4M3FN));
}

export function e5m2Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, blocks * 16, FloatFormat.E5M2));
}

export function fp16Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, blocks * 8, FloatFormat.F16));
}

export function bf16Dot(dst: usize, a: usize, b: usize, blocks: usize): void {
  store<f32>(dst, dotPacked(a, b, blocks * 8, FloatFormat.BF16));
}
