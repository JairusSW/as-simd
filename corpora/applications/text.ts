// All scanners take a byte pointer and a count of full 16-byte blocks.
@inline function eq(x: v128, c: i8): i32 {
  return i8x16.bitmask(i8x16.eq(x, i8x16.splat(c)));
}
@inline function range(x: v128, lo: i8, hi: i8): i32 {
  return i8x16.bitmask(i8x16.ge_u(x, i8x16.splat(lo))) &
    i8x16.bitmask(i8x16.le_u(x, i8x16.splat(hi)));
}

export function csvSpecials(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 34) | eq(x, 44) | eq(x, 10) | eq(x, 13));
    p += 16;
  }
  return count;
}

export function htmlTextEscapes(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 60) | eq(x, 62) | eq(x, 38));
    p += 16;
  }
  return count;
}

export function uriUnreserved(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(range(x, 65, 90) | range(x, 97, 122) | range(x, 48, 57) | eq(x, 45) | eq(x, 46) | eq(x, 95) | eq(x, 126));
    p += 16;
  }
  return count;
}

export function hexDigits(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(range(x, 48, 57) | range(x, 65, 70) | range(x, 97, 102));
    p += 16;
  }
  return count;
}

export function dnaCanonical(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 65) | eq(x, 67) | eq(x, 71) | eq(x, 84));
    p += 16;
  }
  return count;
}

export function utf8Codepoints(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(~range(x, -128, -65) & 0xffff);
    p += 16;
  }
  return count;
}

export function base64Alphabet(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(range(x, 65, 90) | range(x, 97, 122) | range(x, 48, 57) | eq(x, 43) | eq(x, 47));
    p += 16;
  }
  return count;
}

export function jsonWhitespace(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 32) | eq(x, 9) | eq(x, 10) | eq(x, 13));
    p += 16;
  }
  return count;
}

export function markdownEmphasisMarkers(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 42) | eq(x, 95));
    p += 16;
  }
  return count;
}

export function httpHeaderDelimiters(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    count += popcnt(eq(x, 58) | eq(x, 13) | eq(x, 10));
    p += 16;
  }
  return count;
}
