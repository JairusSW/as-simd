// Fold masks from every record. The seeds are part of the public results.
@inline function union(v: v128): i32 {
  return i32x4.extract_lane(v, 0) | i32x4.extract_lane(v, 1) |
         i32x4.extract_lane(v, 2) | i32x4.extract_lane(v, 3);
}
@inline function intersection(v: v128): i32 {
  return i32x4.extract_lane(v, 0) & i32x4.extract_lane(v, 1) &
         i32x4.extract_lane(v, 2) & i32x4.extract_lane(v, 3);
}
@inline function parity(v: v128): i64 {
  return i64x2.extract_lane(v, 0) ^ i64x2.extract_lane(v, 1);
}

export function changedFlags(_: usize, a: usize, b: usize, n: u32): i32 {
  let changed = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const diff = v128.xor(v128.load(a), v128.load(b));
    if (HAND) lanes = v128.or(lanes, diff);
    else changed |= union(diff);
    a += 16;
    b += 16;
  }
  return HAND ? union(lanes) : changed;
}

export function commonFlags(p: usize, n: u32): i32 {
  let common: i32 = 0x7fffffff;
  let lanes = i32x4.splat(-1);
  while (n--) {
    const flags = v128.load(p);
    if (HAND) lanes = v128.and(lanes, flags);
    else common &= intersection(flags);
    p += 16;
  }
  return HAND ? common & intersection(lanes) : common;
}

export function checksum64(p: usize, n: u32): i64 {
  let sum: i64 = 0x123456789abcdef;
  let lanes = i64x2.splat(0);
  while (n--) {
    const words = v128.load(p);
    if (HAND) lanes = v128.xor(lanes, words);
    else sum ^= parity(words);
    p += 16;
  }
  return HAND ? sum ^ parity(lanes) : sum;
}
