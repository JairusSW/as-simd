@inline
export function escapes(x: v128): v128 {
  return v128.or(i16x8.lt_u(x, i16x8.splat(32)),
    v128.or(i16x8.eq(x, i16x8.splat(34)), i16x8.eq(x, i16x8.splat(92))));
}

@inline
export function whitespace(x: v128): v128 {
  const line = v128.or(i16x8.eq(x, i16x8.splat(10)), i16x8.eq(x, i16x8.splat(13)));
  const spacing = v128.or(i16x8.eq(x, i16x8.splat(9)), i16x8.eq(x, i16x8.splat(32)));
  return v128.or(line, spacing);
}
