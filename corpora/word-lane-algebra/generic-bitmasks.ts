// Collect the low and high bits of the two-bit UTF-8 width fields.
export function utfWidthBits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const text = v128.load(a);
    const small = i16x8.lt_u(text, i16x8.splat(0x80));
    const medium = i16x8.lt_u(text, i16x8.splat(0x800));
    const bits = HAND ? i8x16.bitmask(v128.bitselect(small, medium, i16x8.splat(0xff))) :
      (i8x16.bitmask(small) & 0x5555) | (i8x16.bitmask(medium) & 0xaaaa);
    store<u32>(dst, bits);
    dst += 4;
    a += 16;
  }
}

// Collect JSON escape and surrogate candidate bits in separate positions.
export function jsonEscapeBits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const text = v128.load(a);
    const quotes = i16x8.eq(text, i16x8.splat(34));
    const slashes = i16x8.eq(text, i16x8.splat(92));
    const control = i16x8.lt_u(text, i16x8.splat(32));
    const escapes = v128.or(v128.or(quotes, slashes), control);
    const high = i8x16.ge_u(text, i8x16.splat(-40));
    const bits = HAND ? i8x16.bitmask(v128.bitselect(escapes, high, i16x8.splat(0xff))) :
      (i8x16.bitmask(escapes) & 0x5555) | (i8x16.bitmask(high) & 0xaaaa);
    store<u32>(dst, bits);
    dst += 4;
    a += 16;
  }
}

export function changedFlagBits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    const bits = HAND ? i8x16.bitmask(v128.xor(left, right)) & 0xf0ab :
      (i8x16.bitmask(left) & 0xf0ab) ^ (i8x16.bitmask(right) & 0xf0ab);
    store<u32>(dst, bits);
    dst += 4;
    a += 16;
    b += 16;
  }
}

export function sharedFlagBits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    const bits = HAND ? i16x8.bitmask(v128.and(left, right)) & 0xa5 :
      (i16x8.bitmask(left) & 0xa7) & (i16x8.bitmask(right) & 0xf5);
    store<u32>(dst, bits);
    dst += 4;
    a += 16;
    b += 16;
  }
}
