import { borrowExtremum } from "../../assembly/v128/word-memory";

@inline function scan<T, Max>(src: usize, blocks: u32, identity: u64): T {
  let lo = identity, hi = identity;
  while (blocks--) {
    lo = borrowExtremum<T, Max, bool>(lo, load<u64>(src));
    hi = borrowExtremum<T, Max, bool>(hi, load<u64>(src, 8));
    src += 16;
  }
  let best = borrowExtremum<T, Max, bool>(lo, hi);
  best = borrowExtremum<T, Max, bool>(best, best >> 32);
  if (sizeof<T>() <= 2) best = borrowExtremum<T, Max, bool>(best, best >> 16);
  if (sizeof<T>() == 1) best = borrowExtremum<T, Max, bool>(best, best >> 8);
  return <T>best;
}

export function minimumDepth(dst: usize, src: usize, blocks: u32): void {
  const seed = load<u32>(dst, 4);
  const best = blocks ? min<u32>(seed, scan<u32, i32>(src, blocks, u64.MAX_VALUE)) : seed;
  store<u32>(dst, best);
}

export function pcmPeak(dst: usize, src: usize, blocks: u32): void {
  const seed = load<i32>(dst, 4);
  const best = blocks ? max<i32>(seed, scan<i16, bool>(src, blocks, 0x8000800080008000)) : seed;
  store<i32>(dst, best);
}

export function maximumLuma(dst: usize, src: usize, blocks: u32): void {
  const seed = load<u32>(dst, 4);
  const best = blocks ? max<u32>(seed, scan<u8, bool>(src, blocks, 0)) : seed;
  store<u32>(dst, best);
}
