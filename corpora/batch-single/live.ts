export function live(p: usize, blocks: u32, seed: u32): u32 {
  let count = seed;
  let last = i8x16.splat(0);
  while (blocks--) {
    last = v128.load(p);
    count += popcnt(i8x16.bitmask(last));
    p += 16;
  }
  return count ^ i8x16.bitmask(last) ^ <u32>p ^ blocks;
}

export function highBits(p: usize, blocks: u32, seed: u32): u32 {
  let count = seed;
  while (blocks--) {
    count += popcnt(~i8x16.bitmask(v128.load(p)));
    p += 16;
  }
  return count;
}

export function dependent(p: usize, blocks: u32, seed: u32): u32 {
  let count = seed;
  while (blocks--) {
    const predicate = i8x16.eq(v128.load(p), i8x16.splat(<i8>count));
    count += popcnt(i8x16.bitmask(predicate));
    p += 16;
  }
  return count;
}
