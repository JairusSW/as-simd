@inline function pairMatches(a0: v128, b0: v128, a1: v128, b1: v128): v128 {
  const a = i64x2.eq(a0, b0);
  const b = i64x2.eq(a1, b1);
  const packed = i8x16.shuffle(a, b, 0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27);
  return i64x2.eq(packed, i64x2.splat(-1));
}

@inline function count(a: usize, b: usize, n: u32): u32 {
  let acc = i64x2.splat(0);
  if (n >= 4 && u64(a) + u64(n) * 16 <= (u64(memory.size()) << 16) &&
      u64(b) + u64(n) * 16 <= (u64(memory.size()) << 16)) {
    while (n >= 4) {
      acc = i64x2.sub(acc, pairMatches(v128.load(a), v128.load(b), v128.load(a, 16), v128.load(b, 16)));
      acc = i64x2.sub(acc, pairMatches(v128.load(a, 32), v128.load(b, 32), v128.load(a, 48), v128.load(b, 48)));
      a += 64;
      b += 64;
      n -= 4;
    }
  }
  let result = u32(i64x2.extract_lane(acc, 0) + i64x2.extract_lane(acc, 1));
  while (n--) {
    result += u32(!v128.any_true(v128.xor(v128.load(a), v128.load(b))));
    a += 16;
    b += 16;
  }
  return result;
}

export function bytes(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function words(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function pixels(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function ids(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }

@inline function surrogateTags(a: usize, offset: usize = 0): v128 {
  return v128.and(v128.load(a + offset), i16x8.splat(-1024));
}

export function surrogateGroups(a: usize, n: u32): u32 {
  const expected = i32x4.splat(0xdc00d800);
  let acc = i64x2.splat(0);
  if (n >= 4 && u64(a) + u64(n) * 16 <= (u64(memory.size()) << 16)) {
    while (n >= 4) {
      acc = i64x2.sub(acc, pairMatches(surrogateTags(a), expected, surrogateTags(a, 16), expected));
      acc = i64x2.sub(acc, pairMatches(surrogateTags(a, 32), expected, surrogateTags(a, 48), expected));
      a += 64;
      n -= 4;
    }
  }
  let result = u32(i64x2.extract_lane(acc, 0) + i64x2.extract_lane(acc, 1));
  while (n--) {
    result += u32(!v128.any_true(v128.xor(surrogateTags(a), expected)));
    a += 16;
  }
  return result;
}
