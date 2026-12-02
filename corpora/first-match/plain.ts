// Find a JSON quote in a span of complete blocks. Return end on a miss.
export function findQuote(p: usize, end: usize): usize {
  while (p < end) {
    const mask = i8x16.bitmask(i8x16.eq(v128.load(p), i8x16.splat(34)));
    if (mask) return p + ctz(mask);
    p += 16;
  }
  return end;
}

export function findNonAscii(p: usize, end: usize): usize {
  while (p < end) {
    const mask = i8x16.bitmask(v128.load(p));
    if (mask) return p + ctz(mask);
    p += 16;
  }
  return end;
}

export function findUtf16Zero(p: usize, end: usize): usize {
  while (p < end) {
    const mask = i16x8.bitmask(i16x8.eq(v128.load(p), i16x8.splat(0)));
    if (mask) return p + (ctz(mask) << 1);
    p += 16;
  }
  return end;
}
