import { FloatFormat, convertFloat16BufferToFP8 } from "../../assembly/float/index";

export function f16ToE5M2(dst: usize, src: usize, _unused: usize, blocks: usize): void {
  convertFloat16BufferToFP8(dst, src, blocks * 8, FloatFormat.F16, FloatFormat.E5M2, true);
}

export function f16ToE5M2Unsaturated(dst: usize, src: usize, _unused: usize, blocks: usize): void {
  convertFloat16BufferToFP8(dst, src, blocks * 8, FloatFormat.F16, FloatFormat.E5M2, false);
}
