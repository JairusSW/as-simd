// Pack first. All three ASCII classes exclude both saturation endpoints.
@inline function mask(x: v128, kind: i32): i32 {
  if (kind == 0) {
    return i8x16.bitmask(
      v128.or(
        i8x16.lt_u(x, i8x16.splat(32)),
        v128.or(i8x16.eq(x, i8x16.splat(34)), i8x16.eq(x, i8x16.splat(92))),
      ),
    );
  }
  if (kind == 1) {
    const keys = i8x16(32, 0, 0, 0, 0, 0, 0, 0, 0, 9, 10, 0, 0, 13, 0, 0);
    return i8x16.bitmask(
      i8x16.eq(x, i8x16.swizzle(keys, v128.and(x, i8x16.splat(15)))),
    );
  }
  const digit = i8x16.lt_s(i8x16.add(x, i8x16.splat(80)), i8x16.splat(-118));
  const folded = v128.or(x, i8x16.splat(32));
  const letter = i8x16.lt_s(
    i8x16.add(folded, i8x16.splat(31)),
    i8x16.splat(-122),
  );
  return i8x16.bitmask(v128.or(digit, letter));
}


@inline function count(p: usize, blocks: u32, kind: i32): u32 {
  let total: u32 = 0;
  while (blocks >= 2) {
    const x = i8x16.narrow_i16x8_s(v128.load(p), v128.load(p + 16));
    total += popcnt(mask(x, kind));
    p += 32;
    blocks -= 2;
  }
  if (blocks) {
    const x = v128.load(p);
    total += popcnt(mask(i8x16.narrow_i16x8_s(x, x), kind) & 255);
  }
  return total;
}
export function jsonEscapes(p: usize, blocks: u32): u32 {
  return count(p, blocks, 0);
}
export function jsonWhitespace(p: usize, blocks: u32): u32 {
  return count(p, blocks, 1);
}
export function hexDigits(p: usize, blocks: u32): u32 {
  return count(p, blocks, 2);
}
