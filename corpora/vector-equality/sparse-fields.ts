export function recordId(_: usize, a: usize, b: usize, blocks: u32): u32 {
  let matches: u32 = 0;
  while (blocks--) {
    const difference = v128.xor(v128.load(a), v128.load(b));
    matches += u32(!v128.any_true(v128.and(difference, i64x2(0xffffffff, 0))));
    a += 16;
    b += 16;
  }
  return matches;
}

@inline function countBits(a: usize, b: usize, blocks: u32, mask: v128): u32 {
  let matches: u32 = 0;
  while (blocks--) {
    const difference = v128.xor(v128.load(a), v128.load(b));
    matches += u32(!v128.any_true(v128.and(difference, mask)));
    a += 16;
    b += 16;
  }
  return matches;
}

export function statusFlags(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return countBits(a, b, blocks, i64x2(0, 0x0017000000000000));
}

export function idAndType(_: usize, a: usize, b: usize, blocks: u32): u32 {
  let matches: u32 = 0;
  while (blocks--) {
    const difference = v128.xor(v128.load(a), v128.load(b));
    matches += u32(!v128.any_true(v128.and(difference, i64x2(0xffffffff, 0x00ff000000000000))));
    a += 16;
    b += 16;
  }
  return matches;
}
