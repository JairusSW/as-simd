import { byteExtremum, laneExtremum, write } from "../../assembly/v128/word-memory";
import { dilate5x5 as dilateScalar, erode5x5 as erodeScalar, signedPeak5x5 as peakScalar } from "./rectangular-words";

@inline function combine<T, Max>(a: u64, b: u64): u64 {
  return sizeof<T>() == 1 ? byteExtremum<Max>(a, b) : laneExtremum<i16, Max>(a, b);
}

@inline function column<T, Max>(src: usize): u64 {
  const top = combine<T, Max>(load<u64>(src), load<u64>(src, 256));
  const middle = combine<T, Max>(load<u64>(src, 512), load<u64>(src, 768));
  return combine<T, Max>(combine<T, Max>(top, middle), load<u64>(src, 1024));
}

@noInline function outlinedColumn<T, Max>(src: usize): u64 {
  return column<T, Max>(src);
}

@inline function loadColumn<T, Max>(src: usize): u64 {
  if (isDefined(OUTLINE_COLUMN) && OUTLINE_COLUMN == 1) return outlinedColumn<T, Max>(src);
  return column<T, Max>(src);
}

@inline function shift(a: u64, b: u64, bits: i32): u64 {
  return bits == 64 ? b : (a >> bits) | (b << (64 - bits));
}

@inline function five<T, Max>(x: u64, y: u64, pairs: u64, following: u64): u64 {
  const bits = i32(sizeof<T>()) * 8;
  const four = combine<T, Max>(pairs, shift(pairs, following, 2 * bits));
  return combine<T, Max>(four, shift(x, y, 4 * bits));
}

@inline function run<T, Max>(dst: usize, src: usize, blocks: u32): void {
  const span = u64(blocks) << 4;
  const end = u64(src) + 1024 + span + 4 * sizeof<T>();
  const limit = u64(memory.size()) << 16;
  if (blocks >= 8 && end <= limit && u64(dst) + span <= limit &&
      (dst <= src || u64(dst) >= end) && !ASC_FEATURE_THREADS && sizeof<usize>() == 4) {
    const bits = i32(sizeof<T>()) * 8;
    let first = loadColumn<T, Max>(src);
    let second = loadColumn<T, Max>(src + 8);
    let pair = combine<T, Max>(first, shift(first, second, bits));
    while (blocks > 1) {
      const third = loadColumn<T, Max>(src + 16), fourth = loadColumn<T, Max>(src + 24);
      const next = combine<T, Max>(second, shift(second, third, bits));
      const carry = combine<T, Max>(third, shift(third, fourth, bits));
      write(dst, five<T, Max>(first, second, pair, next), five<T, Max>(second, third, next, carry));
      pair = carry;
      first = third;
      second = fourth;
      dst += 16;
      src += 16;
      --blocks;
    }
  }
  if (sizeof<T>() == 2) peakScalar(dst, src, blocks);
  else if (isBoolean<Max>()) dilateScalar(dst, src, blocks);
  else erodeScalar(dst, src, blocks);
}

export function dilate5x5(dst: usize, src: usize, blocks: u32): void {
  run<u8, bool>(dst, src, blocks);
}

export function erode5x5(dst: usize, src: usize, blocks: u32): void {
  run<u8, i32>(dst, src, blocks);
}

export function signedPeak5x5(dst: usize, src: usize, blocks: u32): void {
  run<i16, bool>(dst, src, blocks);
}
