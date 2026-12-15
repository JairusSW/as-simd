@inline function mask(ptr: usize, quotes: bool): v128 {
  const input = v128.load(ptr);
  const offset = i8x16.sub(input, i8x16.splat(91));
  const brackets = i8x16.eq(v128.and(offset, i8x16.splat(<i8>0xdd)), i8x16.splat(0));
  return quotes ? v128.or(brackets, i8x16.eq(input, i8x16.splat(34))) : brackets;
}

@inline function count(ptr: usize, blocks: u32, quotes: bool): u32 {
  let events: u32 = 0;
  while (blocks >= 128) {
    let a = i8x16.splat(0), b = i8x16.splat(0), c = i8x16.splat(0), d = i8x16.splat(0);
    for (let group = 0; group < 32; ++group) {
      a = i8x16.sub(a, mask(ptr, quotes));
      b = i8x16.sub(b, mask(ptr + 16, quotes));
      c = i8x16.sub(c, mask(ptr + 32, quotes));
      d = i8x16.sub(d, mask(ptr + 48, quotes));
      ptr += 64;
    }
    const counts = i8x16.add(i8x16.add(a, b), i8x16.add(c, d));
    const sum = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(counts));
    events += i32x4.extract_lane(sum, 0) + i32x4.extract_lane(sum, 1) +
      i32x4.extract_lane(sum, 2) + i32x4.extract_lane(sum, 3);
    blocks -= 128;
  }
  while (blocks--) {
    events += popcnt(i8x16.bitmask(mask(ptr, quotes)));
    ptr += 16;
  }
  return events;
}

export function countBrackets(ptr: usize, blocks: u32): u32 {
  return count(ptr, blocks, false);
}

export function countBracketsOrQuotes(ptr: usize, blocks: u32): u32 {
  return count(ptr, blocks, true);
}
