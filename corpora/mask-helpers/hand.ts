@inline
function equalBytes(word: u64, needle: u64): u64 {
  const diff = word ^ needle;
  const low: u64 = 0x7f7f7f7f7f7f7f7f;
  return ~(((diff & low) + low) | diff) & 0x8080808080808080;
}

@inline
function structuralMask(word: u64): u32 {
  const folded = word & 0xdfdfdfdfdfdfdfdf;
  const matches = equalBytes(folded, 0x5b5b5b5b5b5b5b5b) |
    equalBytes(folded, 0x5d5d5d5d5d5d5d5d) | equalBytes(word, 0x2222222222222222);
  return u32((matches * 0x0002040810204081) >> 56);
}

@inline
function quiet(word: u64): bool {
  // Adding 512 in each lane makes the requested range unsigned zero through 1023.
  const low: u64 = 0x7fff7fff7fff7fff;
  const high: u64 = 0x8000800080008000;
  const bias: u64 = 0x0200020002000200;
  const shifted = ((word & low) + bias) ^ (word & high);
  return (shifted & 0xfc00fc00fc00fc00) == 0;
}

export function structuralMasks(src: usize, blocks: i32): u32 {
  let masks: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    masks += structuralMask(lo) | (structuralMask(hi) << 8);
    src += 16;
  }
  return masks;
}

export function nonAsciiBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    count += u32(((lo | hi) & 0x8080808080808080) != 0);
    src += 16;
  }
  return count;
}

export function quietBlocks(src: usize, blocks: i32): u32 {
  let count: u32 = 0;
  for (let i = 0; i < blocks; i++) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    count += u32(quiet(lo) && quiet(hi));
    src += 16;
  }
  return count;
}
