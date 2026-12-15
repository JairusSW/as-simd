export function structural(ptr: usize, blocks: u32): i32 {
  let total = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const block = v128.load(ptr);
    total += popcnt(i16x8.bitmask(v128.or(
      v128.or(i16x8.eq(block, i16x8.splat(91)), i16x8.eq(block, i16x8.splat(34))),
      v128.or(i16x8.eq(block, i16x8.splat(93)),
        v128.or(i16x8.eq(block, i16x8.splat(123)), i16x8.eq(block, i16x8.splat(125)))),
    )));
    ptr += 16;
  }
  return total;
}

export function nonClosing(ptr: usize, blocks: u32): i32 {
  let total = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const block = v128.load(ptr);
    total += popcnt(i16x8.bitmask(v128.and(i16x8.ne(block, i16x8.splat(93)), i16x8.ne(block, i16x8.splat(125)))));
    ptr += 16;
  }
  return total;
}
