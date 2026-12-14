import { FloatFormat, encodeFloats } from "../../assembly/float/index";

export function bf16Encode(dst: usize, src: usize, unused: usize, blocks: usize): void {
  encodeFloats(dst, src, blocks * 4, FloatFormat.BF16);
}
