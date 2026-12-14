// Tile diffs and delta encoders can emit changed bits while counting
// which 16-byte records are still identical.
export function deltaChanged(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  let changed: u32 = 0;
  while (blocks--) {
    const delta = v128.xor(v128.load(a), v128.load(b));
    v128.store(dst, delta);
    changed += u32(v128.any_true(delta));
    dst += 16;
    a += 16;
    b += 16;
  }
  return changed;
}

export function deltaMatched(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  let matched: u32 = 0;
  while (blocks--) {
    const left = v128.load(a);
    const right = v128.load(b);
    v128.store(dst, v128.xor(left, right));
    matched += u32(i16x8.bitmask(i16x8.eq(left, right)) == 255);
    dst += 16;
    a += 16;
    b += 16;
  }
  return matched;
}
