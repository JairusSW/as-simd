import {
  bytesPcmMagnitude, bytesLumaBrightness, bytesThresholdImage, bytesVectorGain,
  bytesVectorBias, bytesPcmMix, bytesBitmapDifference, bytesRaidParity,
} from "./native-byte-kernels";

const FIRST = 307;

export function pcmMagnitude(dst: usize, src: usize, _: usize, blocks: u32): void {
  bytesPcmMagnitude(dst - FIRST, src - FIRST, _, FIRST, (blocks << 4) + FIRST);
}

export function lumaBrightness(dst: usize, src: usize, _: usize, blocks: u32): void {
  bytesLumaBrightness(dst - FIRST, src - FIRST, _, FIRST, (blocks << 4) + FIRST);
}

export function thresholdImage(dst: usize, src: usize, _: usize, blocks: u32): void {
  bytesThresholdImage(dst - FIRST, src - FIRST, _, FIRST, usize(blocks << 4) + FIRST);
}

export function vectorGain(dst: usize, src: usize, _: usize, blocks: u32): void {
  bytesVectorGain(dst - FIRST, src - FIRST, _, FIRST, (blocks << 4) + FIRST);
}

export function vectorBias(dst: usize, src: usize, _: usize, blocks: u32): void {
  bytesVectorBias(dst - FIRST, src - FIRST, _, FIRST, usize(blocks << 4) + FIRST);
}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  bytesPcmMix(dst - FIRST, a - FIRST, b - FIRST, FIRST, usize(blocks << 4) + FIRST);
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  bytesBitmapDifference(dst - FIRST, a - FIRST, b - FIRST, FIRST, (blocks << 4) + FIRST);
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  bytesRaidParity(dst - FIRST, a - FIRST, b - FIRST, FIRST, usize(blocks << 4) + FIRST);
}
