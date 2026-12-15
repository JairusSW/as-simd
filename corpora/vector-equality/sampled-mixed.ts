@inline function vectorEqual(a: usize, b: usize, bits: u64): u32 {
  const difference = v128.xor(v128.load(a), v128.load(b));
  return u32(!v128.any_true(v128.and(difference, i64x2.splat(<i64>bits))));
}

@inline function wordEqual(a: usize, b: usize, bits: u64): u32 {
  const lo = load<u64>(a) ^ load<u64>(b);
  const hi = load<u64>(a, 8) ^ load<u64>(b, 8);
  return u32(((lo | hi) & bits) == 0);
}

@inline function count(a: usize, b: usize, blocks: u32, bits: u64): u32 {
  let matches: u32 = 0;
  const bytes = u64(blocks) << 4;
  const memoryEnd = u64(memory.size()) << 16;
  if (!ASC_FEATURE_THREADS && u64(a) + bytes <= memoryEnd && u64(b) + bytes <= memoryEnd) {
    while (blocks >= 4) {
      matches += SCHEDULE == 1 ? wordEqual(a, b, bits) : vectorEqual(a, b, bits);
      matches += SCHEDULE == 0 ? vectorEqual(a + 16, b + 16, bits) : wordEqual(a + 16, b + 16, bits);
      matches += SCHEDULE == 1 ? wordEqual(a + 32, b + 32, bits) : vectorEqual(a + 32, b + 32, bits);
      matches += SCHEDULE == 0 ? vectorEqual(a + 48, b + 48, bits) : wordEqual(a + 48, b + 48, bits);
      a += 64;
      b += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    matches += vectorEqual(a, b, bits);
    a += 16;
    b += 16;
  }
  return matches;
}

export function alpha(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(a, b, blocks, 0xff000000ff000000);
}
export function depth(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(a, b, blocks, 0xffff0000ffff0000);
}
export function timestamp(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(a, b, blocks, 0xffffffff00000000);
}
export function codeUnitPage(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return count(a, b, blocks, 0xff00ff00ff00ff00);
}
