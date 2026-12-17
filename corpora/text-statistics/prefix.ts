export function prefix(): u32 {
  return PREFIX;
}

export function countPrefix(dst: usize, src: usize, blocks: u32): void {
  let prefixHits: u32 = 13;
  let breaks: u32 = 17;
  for (let i: u32 = 0; i < blocks; i++) {
    const value = v128.load(src + (usize(i) << 4));
    prefixHits += popcnt(i8x16.bitmask(i8x16.eq(v128.and(value, i8x16.splat(-64)), i8x16.splat(<i8>PREFIX))));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const value = v128.load(src + (usize(i) << 4));
    breaks += popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(10))));
  }
  store<u32>(dst, prefixHits);
  store<u32>(dst, breaks, 4);
}
