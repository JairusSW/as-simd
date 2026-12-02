// Each set flag represents a UTF-8 continuation byte or a negative PCM sample.
@inline function continuationCount(x: u64): u32 {
  const ones: u64 = 0x0101010101010101;
  if (isDefined(HAND_FLAGS)) return <u32>popcnt(x & ~(x << 1) & (ones << 7));
  const flags = ((x >> 7) & ~(x >> 6)) & ones;
  return <u32>((flags * ones) >> 56);
}

@inline function negativeCount(x: u64): u32 {
  const ones: u64 = 0x0001000100010001;
  if (isDefined(HAND_FLAGS)) return <u32>popcnt(x & (ones << 15));
  return <u32>((((x >> 15) & ones) * ones) >> 48);
}

export function utf8Continuations(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += continuationCount(load<u64>(p)) + continuationCount(load<u64>(p, 8));
    p += 16;
  }
  return count;
}

export function negativeSamples(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += negativeCount(load<u64>(p)) + negativeCount(load<u64>(p, 8));
    p += 16;
  }
  return count;
}
