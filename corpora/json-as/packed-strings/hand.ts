@inline
function __packedStringPage(src: usize, size: u32, dst: usize): bool {
  const end = src + size;
  const finish = dst + size + 3;
  const payload = dst + 2;
  // A page is wholly readable or trapping. Keep the original access order
  // when either span crosses a page or a forward write could change a read.
  return end > src && ((src ^ (end - 1)) | (dst ^ finish)) < 65536 &&
    (payload <= src || payload >= end);
}

@inline
function __packedStringZero(word: u64): bool {
  return ((word - 0x0001000100010001) & ~word & 0x8000800080008000) != 0;
}

@inline
function __packedStringGp(word: u64): bool {
  // This is an ASCII fast path. Every other value uses the original writer.
  if (word & 0xFF80FF80FF80FF80) return false;
  if (__packedStringZero(word & 0xFFE0FFE0FFE0FFE0)) return false;
  return !__packedStringZero(word ^ 0x0022002200220022) &&
    !__packedStringZero(word ^ 0x005C005C005C005C);
}

@inline
function __packedStringShort(a: u64, b: u64): bool {
  if (PACKED_STRING_MODE == 1) return __packedStringGp(a) && __packedStringGp(b);
  return !hasStringSpecial(i64x2.replace_lane(i64x2.splat(a), 1, b));
}

@inline
function __packedStringMedium(a: v128, b: v128): bool {
  const bytes = i8x16.narrow_i16x8_s(a, b);
  const ascii = v128.or(i8x16.eq(bytes, BYTE_QUOTE), v128.or(
    i8x16.eq(bytes, BYTE_BACKSLASH), i8x16.lt_u(bytes, BYTE_SPACE),
  ));
  const first = i16x8.eq(v128.and(a, SURROGATE_MASK), SURROGATE_BASE);
  const last = i16x8.eq(v128.and(b, SURROGATE_MASK), SURROGATE_BASE);
  return !v128.any_true(v128.or(ascii, v128.or(first, last)));
}
