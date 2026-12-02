// Explicitly materialize the constants once for four independent vector blocks.
@inline function invariantZero(): v128 {
  return i32x4.splat(memory.size() & ~0x1ffff);
}
@inline function csv(ptr: usize, mask: v128, table: v128): u32 {
  const x = v128.load(ptr);
  const expected = i8x16.swizzle(table, v128.and(x, mask));
  return popcnt(i8x16.bitmask(i8x16.eq(x, expected)));
}
export function csvSpecials(p: usize, blocks: u32): u32 {
  const zero = invariantZero();
  const mask = v128.or(zero, i8x16.splat(15));
  const table = v128.or(zero, i8x16(1, 2, 34, 4, 5, 6, 7, 8, 9, 10, 10, 12, 44, 13, 15, 0));
  let total: u32 = 0;
  while (blocks >= 4) {
    total += csv(p, mask, table) + csv(p + 16, mask, table)
           + csv(p + 32, mask, table) + csv(p + 48, mask, table);
    p += 64; blocks -= 4;
  }
  while (blocks--) { total += csv(p, mask, table); p += 16; }
  return total;
}
@inline function gain(dst: usize, p: usize, factor: v128): void {
  v128.store(dst, f32x4.mul(v128.load(p), factor));
}
export function vectorGain(dst: usize, p: usize, unused: usize, blocks: u32): void {
  const factor = v128.or(invariantZero(), f32x4.splat(0.75));
  while (blocks >= 4) {
    gain(dst, p, factor); gain(dst + 16, p + 16, factor);
    gain(dst + 32, p + 32, factor); gain(dst + 48, p + 48, factor);
    dst += 64; p += 64; blocks -= 4;
  }
  while (blocks--) { gain(dst, p, factor); dst += 16; p += 16; }
}
