import {
  rangePcmMagnitude, rangeLumaBrightness, rangeThresholdImage, rangeVectorGain,
  rangeVectorBias, rangePcmMix, rangeBitmapDifference, rangeRaidParity,
} from "./native-range-kernels";

const FIRST = 19;
const OFFSET = FIRST << 4;

export function pcmMagnitude(dst: usize, src: usize, _: usize, blocks: u32): void {
  rangePcmMagnitude(dst - OFFSET, src - OFFSET, _, FIRST, u32(blocks + FIRST));
}

export function lumaBrightness(dst: usize, src: usize, _: usize, blocks: u32): void {
  rangeLumaBrightness(dst - OFFSET, src - OFFSET, _, FIRST, u32(blocks + FIRST));
}

export function thresholdImage(dst: usize, src: usize, _: usize, blocks: u32): void {
  rangeThresholdImage(dst - OFFSET, src - OFFSET, _, FIRST, i32(blocks + FIRST));
}

export function vectorGain(dst: usize, src: usize, _: usize, blocks: u32): void {
  rangeVectorGain(dst - OFFSET, src - OFFSET, _, FIRST, u32(blocks + FIRST));
}

export function vectorBias(dst: usize, src: usize, _: usize, blocks: u32): void {
  rangeVectorBias(dst - OFFSET, src - OFFSET, _, FIRST, i32(blocks + FIRST));
}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  rangePcmMix(dst - OFFSET, a - OFFSET, b - OFFSET, FIRST, i32(blocks + FIRST));
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  rangeBitmapDifference(dst - OFFSET, a - OFFSET, b - OFFSET, FIRST, u32(blocks + FIRST));
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  rangeRaidParity(dst - OFFSET, a - OFFSET, b - OFFSET, FIRST, i32(blocks + FIRST));
}
