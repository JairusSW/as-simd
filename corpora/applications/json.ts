// Count bytes that require escaping in a JSON string. Input length is in blocks.
export function countEscapes(ptr: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const bytes = v128.load(ptr);
    const quotes = i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(34)));
    const slashes = i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(92)));
    const controls = i8x16.bitmask(i8x16.lt_u(bytes, i8x16.splat(32)));
    count += popcnt(quotes | slashes | controls);
    ptr += 16;
  }
  return count;
}
