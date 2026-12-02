@inline function first(p: usize, strings: bool): u32 {
  const x = v128.load(p);
  const mask = strings
    ? v128.or(v128.or(i8x16.eq(x, i8x16.splat(34)), i8x16.eq(x, i8x16.splat(92))), i8x16.lt_u(x, i8x16.splat(32)))
    : v128.or(i8x16.eq(x, i8x16.splat(10)), i8x16.eq(x, i8x16.splat(13)));
  return ctz(i8x16.bitmask(mask) | 65536);
}

@inline function scan(p: usize, blocks: u32, strings: bool): u32 {
  let a: u32 = 0, b: u32 = 0, c: u32 = 0, d: u32 = 0;
  while (blocks >= 4) {
    a += first(p, strings);
    b += first(p + 16, strings);
    c += first(p + 32, strings);
    d += first(p + 48, strings);
    blocks -= 4;
    p += 64;
  }
  while (blocks--) {
    a += first(p, strings);
    p += 16;
  }
  return a + b + c + d;
}
export function stringEvents(p: usize, blocks: u32): u32 { return scan(p, blocks, true); }
export function lineBreaks(p: usize, blocks: u32): u32 { return scan(p, blocks, false); }
