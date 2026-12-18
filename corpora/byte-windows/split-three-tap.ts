import { halfRangeExtremum, write } from "../../assembly/v128/word-memory";

// Each byte occupies the bottom of a 16-bit lane. Bit 8 pins the
// subtraction to its lane, and ge expands to a mask of its low byte.
@inline function addExtremum<Max>(a: u64, b: u64): u64 {
  const guard: u64 = 0x0100010001000100;
  const difference = (a | guard) - b;
  const ge = difference & guard;
  const delta = difference & (ge - (ge >> 8));
  return isBoolean<Max>() ? b + delta : a - delta;
}

@inline function combine<Max>(a: u64, b: u64): u64 {
  if (isDefined(SPLIT_ADD)) return addExtremum<Max>(a, b);
  return halfRangeExtremum<u16, Max>(a, b);
}

@inline function split<Max>(first: u64, last: u64): u64 {
  const even: u64 = 0x00ff00ff00ff00ff;
  // Adjacent outputs share their two middle inputs. Keep the common
  // extremum in the low half of each lane until both outputs are ready.
  const pairs = combine<Max>((first >> 8) & even, last & even);
  const lo = combine<Max>(first & even, pairs);
  const hi = combine<Max>((last >> 8) & even, pairs);
  return lo | (hi << 8);
}

@inline function run<Max>(dst: usize, src: usize, blocks: u32): void {
  const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
  const end = u64(src) + span + 2;
  if (blocks >= 8 && end <= limit && u64(dst) + span <= limit && (dst <= src || u64(dst) >= end)) {
    const distance = src - dst;
    const stop = dst + (usize(blocks) << 4);
    while (dst != stop) {
      const from = dst + distance;
      store<u64>(dst, split<Max>(load<u64>(from), load<u64>(from, 2)));
      store<u64>(dst, split<Max>(load<u64>(from, 8), load<u64>(from, 10)), 8);
      dst += 16;
    }
    return;
  }
  while (blocks--) {
    const lo = split<Max>(load<u64>(src), load<u64>(src, 2));
    const hi = split<Max>(load<u64>(src, 8), load<u64>(src, 10));
    write(dst, lo, hi);
    dst += 16;
    src += 16;
  }
}

export function maximum(dst: usize, src: usize, blocks: u32): void {
  run<bool>(dst, src, blocks);
}

export function minimum(dst: usize, src: usize, blocks: u32): void {
  run<i32>(dst, src, blocks);
}

export function parity(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src) ^ load<u64>(src, 1) ^ load<u64>(src, 2);
    const hi = load<u64>(src, 8) ^ load<u64>(src, 9) ^ load<u64>(src, 10);
    write(dst, lo, hi);
    dst += 16;
    src += 16;
  }
}
