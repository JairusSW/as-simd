import { findQuote as finishQuote, findNonAscii as finishAscii, findUtf16Zero as finishZero } from "./plain";

@inline function stripe(p: usize, offset: usize, mode: i32): v128 {
  const x = v128.load(p + offset);
  if (mode == 0) return i8x16.eq(x, i8x16.splat(34));
  if (mode == 2) return i16x8.eq(x, i16x8.splat(0));
  return x;
}

@inline function bulk(p: usize, end: usize, mode: i32): usize {
  if (end >= 64 && u64(end) <= (u64(memory.size()) << 16)) {
    while (p <= end - 64) {
      const a = v128.or(stripe(p, 0, mode), stripe(p, 16, mode));
      const b = v128.or(stripe(p, 32, mode), stripe(p, 48, mode));
      if (i8x16.bitmask(v128.or(a, b))) break;
      p += 64;
    }
  }
  return p;
}

export function findQuote(p: usize, end: usize): usize {
  return finishQuote(bulk(p, end, 0), end);
}
export function findNonAscii(p: usize, end: usize): usize {
  return finishAscii(bulk(p, end, 1), end);
}
export function findUtf16Zero(p: usize, end: usize): usize {
  return finishZero(bulk(p, end, 2), end);
}
