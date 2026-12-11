function structuralBytes(block: v128): u32 {
  const folded = v128.and(block, i8x16.splat(-33));
  const opens = i8x16.eq(folded, i8x16.splat(91));
  const closes = i8x16.eq(folded, i8x16.splat(93));
  const quotes = i8x16.eq(block, i8x16.splat(34));
  return i8x16.bitmask(v128.or(quotes, v128.or(opens, closes)));
}

function containsNonAscii(block: v128): bool {
  return v128.any_true(v128.and(block, i8x16.splat(-128)));
}

function isQuiet(block: v128): bool {
  const aboveFloor = i16x8.ge_s(block, i16x8.splat(-512));
  const belowCeiling = i16x8.le_s(block, i16x8.splat(511));
  return i16x8.all_true(v128.and(aboveFloor, belowCeiling));
}

export function structuralMasks(src: usize, blocks: i32): u32 {
  let masks: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    const block = v128.load(src);
    masks += structuralBytes(block);
    src += 16;
  }
  return masks;
}

export function nonAsciiBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    count += u32(containsNonAscii(v128.load(src)));
    src += 16;
  }
  return count;
}

export function quietBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    const block = v128.load(src);
    count += u32(isQuiet(block));
    src += 16;
  }
  return count;
}
