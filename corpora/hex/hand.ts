// Fold ASCII case before testing the six letters. Signed comparisons let
// each modular byte range use a biasing add and one signed upper bound.
@inline function mask(p: usize): i32 {
  const x = v128.load(p);
  const digits = i8x16.lt_s(i8x16.add(x, i8x16.splat(80)), i8x16.splat(-118));
  const folded = v128.or(x, i8x16.splat(32));
  const letters = i8x16.lt_s(
    i8x16.add(folded, i8x16.splat(31)),
    i8x16.splat(-122),
  );
  return i8x16.bitmask(v128.or(digits, letters));
}

export function hexDigits(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks >= 4) {
    count +=
      popcnt(mask(p)) +
      popcnt(mask(p + 16)) +
      popcnt(mask(p + 32)) +
      popcnt(mask(p + 48));
    p += 64;
    blocks -= 4;
  }
  while (blocks--) {
    count += popcnt(mask(p));
    p += 16;
  }
  return count;
}
