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

export function quoteOrSlash(p: usize, end: usize): usize {
  while (p < end) {
    const x = v128.load(p);
    const mask = i16x8.bitmask(v128.or(i16x8.eq(x, i16x8.splat(34)), i16x8.eq(x, i16x8.splat(92))));
    if (mask) return p + (ctz(mask) << 1);
    p += 16;
  }
  return end;
}

export function observedVector(p: usize, end: usize): i32 {
  let last = i16x8.splat(74);
  while (p < end) {
    last = v128.load(p);
    const mask = i16x8.bitmask(v128.or(i16x8.eq(last, i16x8.splat(34)), i16x8.eq(last, i16x8.splat(92))));
    if (mask) break;
    p += 16;
  }
  return i16x8.extract_lane_u(last, 0);
}

export function endpointNeedles(p: usize, end: usize): usize {
  while (p < end) {
    const x = v128.load(p);
    const mask = i16x8.bitmask(v128.or(i16x8.eq(x, i16x8.splat(0)), i16x8.eq(x, i16x8.splat(255))));
    if (mask) return p + (ctz(mask) << 1);
    p += 16;
  }
  return end;
}
