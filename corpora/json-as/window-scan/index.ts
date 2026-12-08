// Scan bounded UTF-16 windows for the first quote, backslash or control.
export function firstStringEvent(src: usize, end: usize): usize {
  while (src + 32 <= end) {
    const bytes = i8x16.narrow_i16x8_s(v128.load(src), v128.load(src, 16));
    const hits = v128.or(
      i8x16.lt_u(bytes, i8x16.splat(32)),
      v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92))),
    );
    if (v128.any_true(hits)) return src + (usize(ctz(i8x16.bitmask(hits))) << 1);
    src += 32;
  }
  while (src < end) {
    const value = load<u16>(src);
    if (value < 32 || value == 34 || value == 92) return src;
    src += 2;
  }
  return src;
}
