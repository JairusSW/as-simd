// UTF-8 length of BMP text without surrogates.
export function bmpByteLength(p: usize, blocks: u32): u32 {
  let total: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const a = i16x8.ge_u(x, i16x8.splat(0x80));
    const b = i16x8.ge_u(x, i16x8.splat(0x800));
    total += 8 + popcnt(i16x8.bitmask(a)) + popcnt(i16x8.bitmask(b));
    p += 16;
  }
  return total;
}
