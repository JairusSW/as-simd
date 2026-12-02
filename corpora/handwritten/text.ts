// Keep four independent mask/popcount pairs in flight. Each exported
// wrapper supplies a constant classifier, so asc specializes the inner loop.
@inline function lookup(x: v128, table: v128): i32 {
  const key = v128.and(x, i8x16.splat(15));
  return i8x16.bitmask(i8x16.eq(x, i8x16.swizzle(table, key)));
}

@inline function flags(x: v128, lo: v128, hi: v128): i32 {
  const low = i8x16.swizzle(lo, v128.and(x, i8x16.splat(15)));
  const high = i8x16.swizzle(hi, i8x16.shr_u(x, 4));
  return i8x16.bitmask(i8x16.ne(v128.and(low, high), i8x16.splat(0)));
}

@inline function mask(p: usize, kind: i32): i32 {
  const x = v128.load(p);
  // csvSpecials
  if (kind == 0)
    return lookup(
      x,
      i8x16(1, 2, 34, 4, 5, 6, 7, 8, 9, 10, 10, 12, 44, 13, 15, 0),
    );
  // htmlTextEscapes
  if (kind == 1)
    return lookup(
      x,
      i8x16(1, 2, 3, 4, 5, 6, 38, 8, 9, 10, 11, 12, 60, 14, 62, 0),
    );
  // uriUnreserved
  if (kind == 2)
    return flags(
      x,
      i8x16(26, 30, 30, 30, 30, 30, 30, 30, 30, 30, 28, 4, 4, 5, 21, 12),
      i8x16(0, 0, 1, 2, 4, 8, 4, 16, 0, 0, 0, 0, 0, 0, 0, 0),
    );
  // dnaCanonical
  if (kind == 3)
    return lookup(
      x,
      i8x16(1, 65, 3, 67, 84, 6, 7, 71, 9, 10, 11, 12, 13, 14, 15, 0),
    );
  // utf8Codepoints
  if (kind == 4) return i8x16.bitmask(i8x16.ge_s(x, i8x16.splat(-64)));
  // base64Alphabet
  if (kind == 5)
    return flags(
      x,
      i8x16(10, 14, 14, 14, 14, 14, 14, 14, 14, 14, 12, 5, 4, 4, 4, 5),
      i8x16(0, 0, 1, 2, 4, 8, 4, 8, 0, 0, 0, 0, 0, 0, 0, 0),
    );
  // jsonWhitespace
  if (kind == 6)
    return lookup(
      x,
      i8x16(32, 2, 3, 4, 5, 6, 7, 8, 9, 9, 10, 12, 13, 13, 15, 0),
    );
  // markdownEmphasisMarkers
  if (kind == 7)
    return (
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(42))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(95)))
    );
  // httpHeaderDelimiters
  return (
    i8x16.bitmask(i8x16.eq(x, i8x16.splat(58))) |
    i8x16.bitmask(i8x16.eq(x, i8x16.splat(13))) |
    i8x16.bitmask(i8x16.eq(x, i8x16.splat(10)))
  );
}

@inline function count(p: usize, blocks: u32, kind: i32): u32 {
  let n: u32 = 0;
  let b: u32 = 0, c: u32 = 0, d: u32 = 0;
  while (blocks >= 4) {
    if (isDefined(AS_SIMD_SPLIT_COUNTS)) {
      n += popcnt(mask(p, kind));
      b += popcnt(mask(p + 16, kind));
      c += popcnt(mask(p + 32, kind));
      d += popcnt(mask(p + 48, kind));
    } else {
      n +=
        popcnt(mask(p, kind)) +
        popcnt(mask(p + 16, kind)) +
        popcnt(mask(p + 32, kind)) +
        popcnt(mask(p + 48, kind));
    }
    p += 64;
    blocks -= 4;
  }
  while (blocks--) {
    n += popcnt(mask(p, kind));
    p += 16;
  }
  return (n + b) + (c + d);
}
export function csvSpecials(p: usize, blocks: u32): u32 {
  return count(p, blocks, 0);
}
export function htmlTextEscapes(p: usize, blocks: u32): u32 {
  return count(p, blocks, 1);
}
export function uriUnreserved(p: usize, blocks: u32): u32 {
  return count(p, blocks, 2);
}
export function dnaCanonical(p: usize, blocks: u32): u32 {
  return count(p, blocks, 3);
}
export function utf8Codepoints(p: usize, blocks: u32): u32 {
  return count(p, blocks, 4);
}
export function base64Alphabet(p: usize, blocks: u32): u32 {
  return count(p, blocks, 5);
}
export function jsonWhitespace(p: usize, blocks: u32): u32 {
  return count(p, blocks, 6);
}
export function markdownEmphasisMarkers(p: usize, blocks: u32): u32 {
  return count(p, blocks, 7);
}
export function httpHeaderDelimiters(p: usize, blocks: u32): u32 {
  return count(p, blocks, 8);
}
