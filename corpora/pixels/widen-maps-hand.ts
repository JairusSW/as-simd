import {
  lumaAlpha as alphaTail, pcmMix32 as mixTail, pcmWindow as windowTail, pcmGain as gainTail,
} from "./widen-maps";

const ALPHA = 0, MIX = 1, WINDOW = 2, GAIN = 3;

@inline function writePair(dst: usize, a: usize, b: usize, offset: usize, kind: i32): void {
  const x = v128.load(a + offset), y = v128.load(b + offset);
  let lo: v128, hi: v128;
  if (kind == ALPHA) {
    lo = i16x8.extmul_low_i8x16_u(x, y);
    hi = i16x8.extmul_high_i8x16_u(x, y);
  } else if (kind == MIX) {
    lo = i32x4.add(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    hi = i32x4.add(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y));
  } else if (kind == WINDOW) {
    lo = i32x4.extmul_low_i16x8_s(x, y);
    hi = i32x4.extmul_high_i16x8_s(x, y);
  } else {
    lo = i32x4.mul(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_u(y));
    hi = i32x4.mul(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_u(y));
  }
  v128.store(dst + (offset << 1), lo);
  v128.store(dst + (offset << 1), hi, 16);
}

@inline function map(dst: usize, a: usize, b: usize, blocks: u32, kind: i32): void {
  const count = u64(blocks);
  const endA = u64(a) + (count << 3), endB = u64(b) + (count << 3);
  const endDst = u64(dst) + (count << 4), limit = u64(memory.size()) << 16;
  if (endA <= limit && endB <= limit && endDst <= limit &&
      (endA <= dst || endDst <= a) && (endB <= dst || endDst <= b)) {
    while (blocks >= 8) {
      writePair(dst, a, b, 0, kind);
      writePair(dst, a, b, 16, kind);
      writePair(dst, a, b, 32, kind);
      writePair(dst, a, b, 48, kind);
      a += 64;
      b += 64;
      dst += 128;
      blocks -= 8;
    }
  }
  if (kind == ALPHA) alphaTail(dst, a, b, blocks);
  else if (kind == MIX) mixTail(dst, a, b, blocks);
  else if (kind == WINDOW) windowTail(dst, a, b, blocks);
  else gainTail(dst, a, b, blocks);
}

export function lumaAlpha(dst: usize, luma: usize, alpha: usize, blocks: u32): void {
  map(dst, luma, alpha, blocks, ALPHA);
}

export function pcmMix32(dst: usize, left: usize, right: usize, blocks: u32): void {
  map(dst, left, right, blocks, MIX);
}

export function pcmWindow(dst: usize, pcm: usize, weights: usize, blocks: u32): void {
  map(dst, pcm, weights, blocks, WINDOW);
}

export function pcmGain(dst: usize, pcm: usize, gain: usize, blocks: u32): void {
  map(dst, pcm, gain, blocks, GAIN);
}
