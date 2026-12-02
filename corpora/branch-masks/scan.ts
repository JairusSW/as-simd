// Sum the first event position in each packet of input.
@inline function firstEvent(mask: v128): i32 {
  if (isDefined(AS_SIMD_HAND_MASK)) {
    const bits = i8x16.bitmask(mask);
    return bits ? ctz(bits) : 16;
  }
  if (v128.any_true(mask)) return ctz(i8x16.bitmask(mask));
  return 16;
}
export function stringEvents(p: usize, blocks: u32): u32 {
  let sum: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const mask = v128.or(v128.or(i8x16.eq(x, i8x16.splat(34)), i8x16.eq(x, i8x16.splat(92))), i8x16.lt_u(x, i8x16.splat(32)));
    sum += firstEvent(mask);
    p += 16;
  }
  return sum;
}
export function lineBreaks(p: usize, blocks: u32): u32 {
  let sum: u32 = 0;
  while (blocks--) {
    const x = v128.load(p);
    const mask = v128.or(i8x16.eq(x, i8x16.splat(10)), i8x16.eq(x, i8x16.splat(13)));
    sum += firstEvent(mask);
    p += 16;
  }
  return sum;
}
