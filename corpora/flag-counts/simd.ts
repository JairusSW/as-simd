export function utf8Continuations(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const continuation = i8x16.lt_s(v128.load(p), i8x16.splat(-64));
    count += popcnt(i8x16.bitmask(continuation));
    p += 16;
  }
  return count;
}

export function negativeSamples(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += popcnt(i16x8.bitmask(v128.load(p)));
    p += 16;
  }
  return count;
}
