@inline function contribution(p: usize, delta: v128): v128 {
  const x = v128.load(p);
  if (LOOKUP) {
    // ASCII maps to negative indices (zero result). The upper half of
    // the byte range maps to 0..15 in groups of eight.
    const idx = i8x16.shr_s(v128.xor(x, i8x16.splat(-128)), 3);
    const table = i8x16(-1,-1,-1,-1,-1,-1,-1,-1,0,0,0,0,0,0,1,0);
    return i8x16.add(delta, i8x16.swizzle(table, idx));
  }
  const cont = i8x16.lt_s(x, i8x16.splat(-64));
  const four = i8x16.eq(v128.and(x, i8x16.splat(-8)), i8x16.splat(-16));
  return i8x16.sub(i8x16.add(delta, cont), four);
}

// Returns the UTF-16 length computed by utf-as for this byte sequence.
export function utf16_length_from_utf8(src: usize, len: i32): i32 {
  if (len <= 0) return 0;
  let pos = 0;
  while (pos <= len - 64) {
    const p = src + <usize>pos;
    const any = v128.or(v128.or(v128.load(p), v128.load(p, 16)),
                        v128.or(v128.load(p, 32), v128.load(p, 48)));
    if (i8x16.bitmask(any)) break;
    pos += 64;
  }

  let total = len;
  while (pos <= len - 16) {
    // At most 127 contributions of either sign per lane before widening.
    const end = pos + min<i32>((len - pos) & ~15, 127 * 16);
    let delta = i8x16.splat(0);
    if (INDEPENDENT) {
      let b = delta, c = delta, d = delta;
      while (pos <= end - 64) {
        const p = src + <usize>pos;
        delta = contribution(p, delta);
        b = contribution(p + 16, b);
        c = contribution(p + 32, c);
        d = contribution(p + 48, d);
        pos += 64;
      }
      delta = i8x16.add(i8x16.add(delta, b), i8x16.add(c, d));
    }
    while (pos < end) {
      delta = contribution(src + <usize>pos, delta);
      pos += 16;
    }
    const words = i32x4.extadd_pairwise_i16x8_s(i16x8.extadd_pairwise_i8x16_s(delta));
    total += i32x4.extract_lane(words, 0) + i32x4.extract_lane(words, 1)
           + i32x4.extract_lane(words, 2) + i32x4.extract_lane(words, 3);
  }
  while (pos < len) {
    const b = load<u8>(src + <usize>pos);
    if ((b & 0xc0) == 0x80) total--;
    if ((b & 0xf8) == 0xf0) total++;
    pos++;
  }
  return total;
}
