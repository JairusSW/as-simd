/** Strict UTF-16LE → UTF-8 scalar. Returns bytes written, or -1 on lone/invalid surrogate. */
// @ts-ignore: decorator
@inline export function scalar_encode(src: usize, len: i32, dst: usize): i32 {
  let i: i32 = 0;
  let out: usize = dst;
  while (i < len) {
    const w: u32 = load<u16>(src + (<usize>i << 1));
    if (w < 0x80) {
      store<u8>(out, <u8>w);
      out += 1;
      i += 1;
    } else if (w < 0x800) {
      store<u8>(out, <u8>(0xC0 | (w >> 6)));
      store<u8>(out, <u8>(0x80 | (w & 0x3F)), 1);
      out += 2;
      i += 1;
    } else if (w < 0xD800 || w >= 0xE000) {
      store<u8>(out, <u8>(0xE0 | (w >> 12)));
      store<u8>(out, <u8>(0x80 | ((w >> 6) & 0x3F)), 1);
      store<u8>(out, <u8>(0x80 | (w & 0x3F)), 2);
      out += 3;
      i += 1;
    } else if (w < 0xDC00) {
      if (i + 1 >= len) return -1;
      const w2: u32 = load<u16>(src + (<usize>(i + 1) << 1));
      if (w2 < 0xDC00 || w2 >= 0xE000) return -1;
      const cp = (((w - 0xD800) << 10) | (w2 - 0xDC00)) + 0x10000;
      store<u8>(out, <u8>(0xF0 | (cp >> 18)));
      store<u8>(out, <u8>(0x80 | ((cp >> 12) & 0x3F)), 1);
      store<u8>(out, <u8>(0x80 | ((cp >> 6) & 0x3F)), 2);
      store<u8>(out, <u8>(0x80 | (cp & 0x3F)), 3);
      out += 4;
      i += 2;
    } else {
      return -1;
    }
  }
  return <i32>(out - dst);
}
/** Strict UTF-8 → UTF-16LE scalar for one code point. Returns
 *  `(units << 32) | bytes_consumed`, or `0` on malformed/truncated input. */
// @ts-ignore: decorator
@inline export function scalar_decode_one(src: usize, remaining: i32, dst: usize): u64 {
  if (remaining <= 0) return 0;
  const b0 = <u32>load<u8>(src);
  if (b0 < 0x80) {
    store<u16>(dst, <u16>b0);
    return (<u64>1 << 32) | 1;
  }
  if (b0 < 0xC2) return 0;
  if (b0 < 0xE0) {
    if (remaining < 2) return 0;
    const b1 = <u32>load<u8>(src, 1);
    if ((b1 & 0xC0) != 0x80) return 0;
    const cp = ((b0 & 0x1F) << 6) | (b1 & 0x3F);
    store<u16>(dst, <u16>cp);
    return (<u64>1 << 32) | 2;
  }
  if (b0 < 0xF0) {
    if (remaining < 3) return 0;
    const b1 = <u32>load<u8>(src, 1);
    const b2 = <u32>load<u8>(src, 2);
    if ((b1 & 0xC0) != 0x80 || (b2 & 0xC0) != 0x80) return 0;
    const cp = ((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F);
    if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) return 0;
    store<u16>(dst, <u16>cp);
    return (<u64>1 << 32) | 3;
  }
  if (b0 < 0xF5) {
    if (remaining < 4) return 0;
    const b1 = <u32>load<u8>(src, 1);
    const b2 = <u32>load<u8>(src, 2);
    const b3 = <u32>load<u8>(src, 3);
    if ((b1 & 0xC0) != 0x80 || (b2 & 0xC0) != 0x80 || (b3 & 0xC0) != 0x80) return 0;
    const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3F) << 12) | ((b2 & 0x3F) << 6) | (b3 & 0x3F);
    if (cp < 0x10000 || cp > 0x10FFFF) return 0;
    const v = cp - 0x10000;
    const hi: u32 = 0xD800 | (v >> 10);
    const lo: u32 = 0xDC00 | (v & 0x3FF);
    store<u16>(dst, <u16>hi);
    store<u16>(dst, <u16>lo, 2);
    return (<u64>2 << 32) | 4;
  }
  return 0;
}
