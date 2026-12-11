export * from "../handwritten/buffers";

@inline function eq(x: v128, c: i8): v128 {
  return i8x16.eq(x, i8x16.splat(c));
}

@inline function range(x: v128, start: i8, last: i8): v128 {
  return i8x16.le_u(i8x16.sub(x, i8x16.splat(start)), i8x16.splat(last - start));
}

@inline function either(a: v128, b: v128, c: v128): v128 {
  return v128.or(v128.or(a, b), c);
}

@inline function classify(x: v128, kind: i32): v128 {
  if (kind == 0) return either(eq(x, 34), eq(x, 92), i8x16.lt_u(x, i8x16.splat(32)));
  if (kind == 1) return either(eq(x, 34), eq(x, 44), v128.or(eq(x, 10), eq(x, 13)));
  if (kind == 2) return either(eq(x, 60), eq(x, 62), eq(x, 38));
  if (kind == 3) {
    const alnum = v128.or(range(v128.or(x, i8x16.splat(32)), 97, 122), range(x, 48, 57));
    return either(alnum, v128.or(eq(x, 45), eq(x, 46)), v128.or(eq(x, 95), eq(x, 126)));
  }
  if (kind == 4) return v128.or(range(x, 48, 57), range(v128.or(x, i8x16.splat(32)), 97, 102));
  if (kind == 5) return either(eq(x, 65), eq(x, 67), v128.or(eq(x, 71), eq(x, 84)));
  if (kind == 6) return i8x16.ge_s(x, i8x16.splat(-64));
  if (kind == 7) {
    const letters = range(v128.or(x, i8x16.splat(32)), 97, 122);
    return either(letters, range(x, 48, 57), v128.or(eq(x, 43), eq(x, 47)));
  }
  if (kind == 8) return either(eq(x, 32), range(x, 9, 10), eq(x, 13));
  if (kind == 9) return v128.or(eq(x, 42), eq(x, 95));
  return either(eq(x, 58), eq(x, 13), eq(x, 10));
}

@inline function count(src: usize, blocks: u32, kind: i32): u32 {
  let total: u32 = 0;
  while (blocks >= 128) {
    let a = i8x16.splat(0);
    let b = i8x16.splat(0);
    let c = i8x16.splat(0);
    let d = i8x16.splat(0);
    const stop = src + 2048;
    do {
      a = i8x16.sub(a, classify(v128.load(src), kind));
      b = i8x16.sub(b, classify(v128.load(src, 16), kind));
      c = i8x16.sub(c, classify(v128.load(src, 32), kind));
      d = i8x16.sub(d, classify(v128.load(src, 48), kind));
      src += 64;
    } while (src != stop);
    const accumulated = i8x16.add(i8x16.add(a, b), i8x16.add(c, d));
    const sums = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(accumulated));
    total += i32x4.extract_lane(sums, 0) + i32x4.extract_lane(sums, 1) +
      i32x4.extract_lane(sums, 2) + i32x4.extract_lane(sums, 3);
    blocks -= 128;
  }
  while (blocks--) {
    total += popcnt(i8x16.bitmask(classify(v128.load(src), kind)));
    src += 16;
  }
  return total;
}

export function countEscapes(src: usize, blocks: u32): u32 { return count(src, blocks, 0); }
export function csvSpecials(src: usize, blocks: u32): u32 { return count(src, blocks, 1); }
export function htmlTextEscapes(src: usize, blocks: u32): u32 { return count(src, blocks, 2); }
export function uriUnreserved(src: usize, blocks: u32): u32 { return count(src, blocks, 3); }
export function hexDigits(src: usize, blocks: u32): u32 { return count(src, blocks, 4); }
export function dnaCanonical(src: usize, blocks: u32): u32 { return count(src, blocks, 5); }
export function utf8Codepoints(src: usize, blocks: u32): u32 { return count(src, blocks, 6); }
export function base64Alphabet(src: usize, blocks: u32): u32 { return count(src, blocks, 7); }
export function jsonWhitespace(src: usize, blocks: u32): u32 { return count(src, blocks, 8); }
export function markdownEmphasisMarkers(src: usize, blocks: u32): u32 { return count(src, blocks, 9); }
export function httpHeaderDelimiters(src: usize, blocks: u32): u32 { return count(src, blocks, 10); }
