@inline function lte(x: v128, max: u8): v128 {
  return i8x16.le_u(x, i8x16.splat(max));
}

@inline function digit(x: v128): v128 {
  return i8x16.lt_u(i8x16.sub(x, i8x16.splat(48)), i8x16.splat(10));
}

@inline function lower(x: v128): v128 {
  return v128.or(x, i8x16.splat(32));
}

@inline function hexLetter(x: v128): v128 {
  return lte(i8x16.sub(lower(x), i8x16.splat(97)), 5);
}

export function utf8NonLeading(ptr: usize, blocks: u32): u32 {
  let total = 0;
  while (blocks--) {
    const x = v128.load(ptr);
    const match = HAND ? i8x16.lt_u(x, i8x16.splat(-64)) :
      v128.or(i8x16.lt_u(x, i8x16.splat(-128)), i8x16.eq(v128.and(x, i8x16.splat(-64)), i8x16.splat(-128)));
    total += popcnt(i8x16.bitmask(match));
    ptr += 16;
  }
  return total;
}

export function hexCandidates(ptr: usize, blocks: u32): u32 {
  let total = 0;
  while (blocks--) {
    const x = v128.load(ptr);
    const match = HAND ? v128.or(digit(x), hexLetter(x)) :
      v128.or(v128.and(i8x16.ge_u(x, i8x16.splat(48)), i8x16.le_u(x, i8x16.splat(57))),
        v128.and(i8x16.ge_u(lower(x), i8x16.splat(97)), i8x16.le_u(lower(x), i8x16.splat(102))));
    total += popcnt(i8x16.bitmask(match));
    ptr += 16;
  }
  return total;
}

@inline function numberTable(x: v128): v128 {
  const lo = v128.and(x, i8x16.splat(15));
  const hi = i8x16.shr_u(x, 4);
  const cols = i8x16(2,2,2,2,2,6,2,2,2,2,0,1,0,1,1,0);
  const rows = i8x16(0,0,1,2,4,0,4,0,0,0,0,0,0,0,0,0);
  return i8x16.ne(v128.and(i8x16.swizzle(cols, lo), i8x16.swizzle(rows, hi)), i8x16.splat(0));
}

export function numberCandidates(ptr: usize, blocks: u32): u32 {
  let total = 0;
  while (blocks--) {
    const x = v128.load(ptr);
    const match = HAND ? numberTable(x) :
      v128.or(v128.or(digit(x), i8x16.eq(lower(x), i8x16.splat(101))),
        v128.or(i8x16.eq(x, i8x16.splat(43)),
          v128.or(i8x16.eq(x, i8x16.splat(45)), i8x16.eq(x, i8x16.splat(46)))));
    total += popcnt(i8x16.bitmask(match));
    ptr += 16;
  }
  return total;
}

export function tokenCandidates(ptr: usize, blocks: u32): u32 {
  let total = 0;
  while (blocks--) {
    const x = v128.load(ptr);
    const c = lower(x);
    const letters = HAND ? lte(i8x16.sub(c, i8x16.splat(97)), 25) :
      v128.and(i8x16.ge_u(c, i8x16.splat(97)), i8x16.le_u(c, i8x16.splat(122)));
    const match = v128.or(v128.or(letters, digit(x)),
      v128.or(i8x16.eq(x, i8x16.splat(45)), i8x16.eq(x, i8x16.splat(95))));
    total += popcnt(i8x16.bitmask(match));
    ptr += 16;
  }
  return total;
}
