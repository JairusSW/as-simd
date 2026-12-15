@inline function isBracket(block: v128): v128 {
  if (isDefined(HAND)) {
    const translated = i16x8.sub(block, i16x8.splat(91));
    return i16x8.eq(v128.and(translated, i16x8.splat(<i16>0xffdd)), i16x8.splat(0));
  }
  return v128.or(
    v128.or(i16x8.eq(block, i16x8.splat(91)), i16x8.eq(block, i16x8.splat(93))),
    v128.or(i16x8.eq(block, i16x8.splat(123)), i16x8.eq(block, i16x8.splat(125))),
  );
}

// Only a quotation mark and an opening or closing bracket change the state
// of a structural scanner when it is outside a string.
export function structural(ptr: usize, blocks: u32): i32 {
  let count = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const block = v128.load(ptr);
    const events = v128.or(isBracket(block), i16x8.eq(block, i16x8.splat(34)));
    count += popcnt(i16x8.bitmask(events));
    ptr += 16;
  }
  return count;
}

export function nonClosing(ptr: usize, blocks: u32): i32 {
  let count = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const block = v128.load(ptr);
    const nonClosing = isDefined(HAND)
      ? i16x8.ne(v128.and(block, i16x8.splat(<i16>0xffdf)), i16x8.splat(93))
      : v128.and(i16x8.ne(block, i16x8.splat(93)), i16x8.ne(block, i16x8.splat(125)));
    count += popcnt(i16x8.bitmask(nonClosing));
    ptr += 16;
  }
  return count;
}
