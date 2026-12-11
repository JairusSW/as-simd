// Find the first quote, backslash or control in a bounded UTF-16 string.
// The caller supplies an ordered, even-length window in linear memory.
export function firstStringEvent(src: usize, end: usize): usize {
  let mask: i32 = 0;
  while (end - src >= 32) {
    const bytes = i8x16.narrow_i16x8_s(v128.load(src), v128.load(src, 16));
    const hits = v128.or(
      i8x16.lt_u(bytes, i8x16.splat(32)),
      v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92))),
    );
    if ((mask = i8x16.bitmask(hits)) != 0) break;
    src += 32;
  }
  if (mask) return src + (usize(ctz(mask)) << 1);
  while (src < end) {
    const value = load<u16>(src);
    if (value < 32 || value == 34 || value == 92) return src;
    src += 2;
  }
  return src;
}
