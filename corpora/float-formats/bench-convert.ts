import { FloatFormat, decodeFloats, encodeFloats } from "../../assembly/float/index";

export function fp4Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.E2M1);
}

export function e2m3Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.E2M3);
}

export function e2m3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.E2M3);
}

export function e3m2Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.E3M2);
}

export function e3m2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.E3M2);
}

export function e4m3Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.E4M3FN);
}

export function e4m3Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.E4M3FN);
}

export function e5m2Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.E5M2);
}

export function e5m2Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.E5M2);
}

export function fp16Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.F16);
}

export function fp16Decode(dst: usize, a: usize, b: usize, blocks: usize): void {
  decodeFloats(dst, a, blocks * 4, FloatFormat.F16);
}
