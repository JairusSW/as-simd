@inline function xor4(a: v128, b: v128, c: v128, d: v128): v128 {
  return v128.xor(v128.xor(a, b), v128.xor(c, d));
}

// Each bit plane holds the low bit of each packed nibble at that position.
// The Boolean equations implement the PRESENT substitution on both nibbles.
@inline export function substitute(x: v128): v128 {
  const ones = i8x16.splat(0x11);
  const a = v128.and(x, ones);
  const b = v128.and(i8x16.shr_u(x, 1), ones);
  const c = v128.and(i8x16.shr_u(x, 2), ones);
  const d = v128.and(i8x16.shr_u(x, 3), ones);
  const ab = v128.and(a, b), bc = v128.and(b, c);
  const ad = v128.and(a, d), bd = v128.and(b, d), cd = v128.and(c, d);
  const abc = v128.and(a, bc), abd = v128.and(a, bd), acd = v128.and(a, cd);
  const cubic = v128.xor(abd, acd);
  const y0 = xor4(a, c, bc, d);
  const y1 = v128.xor(xor4(b, abc, d, bd), v128.xor(cd, cubic));
  const y2 = v128.xor(xor4(ones, ab, c, d), v128.xor(v128.xor(ad, bd), cubic));
  const y3 = v128.xor(xor4(ones, a, b, bc), v128.xor(v128.xor(abc, d), cubic));
  return v128.or(v128.or(y0, i8x16.shl(y1, 1)),
    v128.or(i8x16.shl(y2, 2), i8x16.shl(y3, 3)));
}
