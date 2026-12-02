
@inline function matches(p: usize): v128 {
  const x = v128.load(p);
  return v128.or(
    i8x16.lt_u(x, i8x16.splat(32)),
    v128.or(i8x16.eq(x, i8x16.splat(34)), i8x16.eq(x, i8x16.splat(92))),
  );
}
export function countEscapes(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks >= 64) {
    let a = i8x16.splat(0),
      b = a,
      c = a,
      d = a;
    const end = p + 1024;
    do {
      a = i8x16.sub(a, matches(p));
      b = i8x16.sub(b, matches(p + 16));
      c = i8x16.sub(c, matches(p + 32));
      d = i8x16.sub(d, matches(p + 48));
      p += 64;
    } while (p != end);
    const lanes = i8x16.add(i8x16.add(a, b), i8x16.add(c, d));
    const words = i32x4.extadd_pairwise_i16x8_u(
      i16x8.extadd_pairwise_i8x16_u(lanes),
    );
    count +=
      i32x4.extract_lane(words, 0) +
      i32x4.extract_lane(words, 1) +
      i32x4.extract_lane(words, 2) +
      i32x4.extract_lane(words, 3);
    blocks -= 64;
  }
  while (blocks--) {
    count += popcnt(i8x16.bitmask(matches(p)));
    p += 16;
  }
  return count;
}
