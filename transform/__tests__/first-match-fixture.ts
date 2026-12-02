// An inclusive bound denotes the last permitted block start.
export function stopAtSlash(p: usize, last: usize): usize {
  while (p <= last) {
    if (i16x8.bitmask(i16x8.eq(v128.load(p), i16x8.splat(92)))) break;
    p += 16;
  }
  return p;
}

export function lastMask(p: usize, end: usize): i32 {
  let mask = 123;
  while (p < end) {
    mask = i8x16.bitmask(v128.load(p));
    if (mask) return mask;
    p += 16;
  }
  return mask;
}
