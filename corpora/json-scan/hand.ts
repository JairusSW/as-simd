@inline function matches(ptr: usize): v128 {
  const x = v128.load(ptr);
  return v128.or(i8x16.lt_u(x, i8x16.splat(32)),
    v128.or(i8x16.eq(x, i8x16.splat(34)), i8x16.eq(x, i8x16.splat(92))));
}

export function countEscapes(ptr: usize, blocks: u32): u32 {
  let total: u32 = 0;
  while (blocks >= 4) {
    const a = matches(ptr);
    const b = matches(ptr + 16);
    const c = matches(ptr + 32);
    const d = matches(ptr + 48);
    if (v128.any_true(v128.or(v128.or(a, b), v128.or(c, d)))) {
      total += popcnt(i8x16.bitmask(a) | (i8x16.bitmask(b) << 16));
      total += popcnt(i8x16.bitmask(c) | (i8x16.bitmask(d) << 16));
    }
    blocks -= 4;
    ptr += 64;
  }
  while (blocks--) {
    total += popcnt(i8x16.bitmask(matches(ptr)));
    ptr += 16;
  }
  return total;
}
