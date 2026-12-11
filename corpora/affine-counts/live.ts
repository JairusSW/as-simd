export function live(p: usize, blocks: u32, seed: u32): u32 {
  let total = seed;
  let last = i16x8.splat(0);
  while (blocks--) {
    last = v128.load(p);
    total += popcnt(i16x8.bitmask(last)) + popcnt(i16x8.bitmask(i16x8.eq(last, i16x8.splat(-1)))) - 17;
    p += 16;
  }
  return total ^ <u32>p ^ blocks ^ i16x8.bitmask(last);
}

export function byteTotal(p: usize, blocks: u32, seed: u32): u32 {
  let total = seed;
  while (blocks--) {
    const x = v128.load(p);
    total += 3 + popcnt(i8x16.bitmask(x)) + popcnt(i8x16.bitmask(i8x16.lt_s(x, i8x16.splat(0))));
    p += 16;
  }
  return total;
}

export function strict(p: usize, blocks: u32, seed: u32): u32 {
  let total = seed;
  const end = p + (<usize>blocks << 4);
  while (p < end) {
    total += 5 + popcnt(i16x8.bitmask(v128.load(p)));
    p += 16;
  }
  return total ^ <u32>p;
}

export function dependent(p: usize, blocks: u32, seed: u32): u32 {
  let total = seed;
  while (blocks--) {
    total += 1 + popcnt(i16x8.bitmask(i16x8.eq(v128.load(p), i16x8.splat(<i16>total))));
    p += 16;
  }
  return total;
}
