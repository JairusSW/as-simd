import { FloatFormat, encodeFloats } from "../../assembly/float/index";

export function fp16Encode(dst: usize, a: usize, b: usize, blocks: usize): void {
  encodeFloats(dst, a, blocks * 4, FloatFormat.F16);
}
