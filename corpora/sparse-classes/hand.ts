export function jsonStructural(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const key = v128.and(v128.xor(x, i16x8.shr_u(x, 2)), i8x16.splat(15));
    const table = i8x16(4, 0, 125, 0, 58, 123, 0, 44, 0, 0, 93, 0, 0, 91, 0, 0);
    const mask = i8x16.bitmask(i8x16.eq(x, i8x16.swizzle(table, key)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
export function sourceBrackets(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const key = v128.and(v128.xor(x, i16x8.shr_u(x, 3)), i8x16.splat(15));
    const table = i8x16(
      91,
      0,
      125,
      0,
      123,
      0,
      93,
      0,
      0,
      62,
      0,
      60,
      41,
      40,
      0,
      0,
    );
    const mask = i8x16.bitmask(i8x16.eq(x, i8x16.swizzle(table, key)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
export function operatorBytes(p: usize, blocks: u32): u32 {
  let n: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const key = v128.and(v128.xor(x, i16x8.shr_u(x, 1)), i8x16.splat(15));
    const table = i8x16(2, 62, 60, 61, 0, 0, 0, 37, 47, 0, 0, 0, 0, 0, 43, 42);
    const mask = i8x16.bitmask(i8x16.eq(x, i8x16.swizzle(table, key)));
    n += popcnt(mask);
    p += 16;
  }
  return n;
}
