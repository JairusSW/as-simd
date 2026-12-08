// Four four-byte sequences become four packed surrogate pairs.
@inline function codePoints(input: v128): v128 {
  return v128.or(
    v128.or(i32x4.shl(v128.and(input, i32x4.splat(7)), 18),
            i32x4.shl(v128.and(input, i32x4.splat(0x3f00)), 4)),
    v128.or(v128.and(i32x4.shr_u(input, 10), i32x4.splat(0xfc0)),
            v128.and(i32x4.shr_u(input, 24), i32x4.splat(0x3f))),
  );
}
