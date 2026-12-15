// JSON byte predicates before quote/escape handling. These count events,
// including brackets inside strings, as a front end to a structural scan.

@inline function bracketMask(input: v128): v128 {
  if (HAND) {
    const offset = i8x16.sub(input, i8x16.splat(91));
    return i8x16.eq(v128.and(offset, i8x16.splat(<i8>0xdd)), i8x16.splat(0));
  }
  return v128.or(
    v128.or(i8x16.eq(input, i8x16.splat(91)), i8x16.eq(input, i8x16.splat(93))),
    v128.or(i8x16.eq(input, i8x16.splat(123)), i8x16.eq(input, i8x16.splat(125))),
  );
}

@inline function count(p: usize, blocks: u32, quotes: bool): u32 {
  let events: u32 = 0;
  while (blocks--) {
    const input = v128.load(p);
    let mask = bracketMask(input);
    if (quotes) mask = v128.or(mask, i8x16.eq(input, i8x16.splat(34)));
    events += popcnt(i8x16.bitmask(mask));
    p += 16;
  }
  return events;
}

export function countBrackets(p: usize, blocks: u32): u32 {
  return count(p, blocks, false);
}

export function countBracketsOrQuotes(p: usize, blocks: u32): u32 {
  return count(p, blocks, true);
}
