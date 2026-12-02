@inline export function substitute(x: v128): v128 {
  const low = i8x16(12, 5, 6, 11, 9, 0, 10, 13, 3, 14, 15, 8, 4, 7, 1, 2);
  const high = i8x16.shl(low, 4);
  return v128.or(i8x16.swizzle(low, v128.and(x, i8x16.splat(15))),
    i8x16.swizzle(high, i8x16.shr_u(x, 4)));
}
