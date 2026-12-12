import { window } from "./word-hand-helper";

export function stereoGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 21357, false, 28672);
}

export function stereoPan(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 0, false, 24576);
}

export function stereoPhase(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, -32768, false, -12345);
}

export function stereoMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 24576, true, -16384);
}
