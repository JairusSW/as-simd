// Count complete matching records, including unsigned UTF-16 surrogate tags.
@inline function equal(a: v128, b: v128, kind: i32): bool {
  if (HAND) return !v128.any_true(v128.xor(a, b));
  if (kind == 0) return i8x16.bitmask(i8x16.eq(a, b)) == 65535;
  if (kind == 1) return i16x8.bitmask(i16x8.eq(a, b)) == 255;
  if (kind == 2) return i32x4.bitmask(i32x4.eq(a, b)) == 15;
  return i64x2.bitmask(i64x2.eq(a, b)) == 3;
}
@inline function gpEqual(a: usize, b: usize): bool {
  const low = load<u64>(a) ^ load<u64>(b);
  const high = load<u64>(a, 8) ^ load<u64>(b, 8);
  return (low | high) == 0;
}
@inline function simdEqual(a: usize, b: usize): bool {
  return !v128.any_true(v128.xor(v128.load(a), v128.load(b)));
}
@inline function count(a: usize, b: usize, n: u32, kind: i32): u32 {
  let result: u32 = 0;
  if (HAND >= 2) {
    while (n >= 4) {
      result += u32(HAND == 2 ? gpEqual(a,b) : simdEqual(a,b));
      result += u32(HAND == 2 ? gpEqual(a+16,b+16) : simdEqual(a+16,b+16));
      result += u32(HAND == 4 ? simdEqual(a+32,b+32) : gpEqual(a+32,b+32));
      result += u32(HAND == 4 ? simdEqual(a+48,b+48) : gpEqual(a+48,b+48));
      a += 64;
      b += 64;
      n -= 4;
    }
  }
  while (n--) {
    result += u32(equal(v128.load(a), v128.load(b), kind));
    a += 16;
    b += 16;
  }
  return result;
}
export function bytes(_: usize, a: usize, b: usize, n: u32): u32 { return count(a,b,n,0); }
export function words(_: usize, a: usize, b: usize, n: u32): u32 { return count(a,b,n,1); }
export function pixels(_: usize, a: usize, b: usize, n: u32): u32 { return count(a,b,n,2); }
export function ids(_: usize, a: usize, b: usize, n: u32): u32 { return count(a,b,n,3); }
export function surrogateGroups(a: usize, n: u32): u32 {
  let result: u32 = 0;
  while (n--) {
    const tags = v128.and(v128.load(a), i16x8.splat(-1024));
    result += u32(equal(tags, i32x4.splat(0xdc00d800), 1));
    a += 16;
  }
  return result;
}
