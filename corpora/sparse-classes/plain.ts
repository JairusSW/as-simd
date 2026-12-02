export function jsonStructural(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const mask =
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(123))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(125))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(91))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(93))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(44))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(58)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
export function sourceBrackets(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const mask =
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(91))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(93))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(40))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(41))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(123))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(125))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(60))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(62)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
export function operatorBytes(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const mask =
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(43))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(42))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(47))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(37))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(61))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(60))) |
      i8x16.bitmask(i8x16.eq(x, i8x16.splat(62)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
