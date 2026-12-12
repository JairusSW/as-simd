import { window } from "./word-hand-helper";

export function windowPositive(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 21357, false);
}

export function windowNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, -12345, false);
}

export function phaseReverse(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, -32768, false);
}

export function mixWindow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 24576, true);
}
