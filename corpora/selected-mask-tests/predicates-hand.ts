export function opaqueGroups(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  const alphaMask: u64 = 0xff000000ff000000;
  let count: u32 = 0;
  while (blocks--) {
    const lo = load<u64>(ptr), hi = load<u64>(ptr, 8);
    count += u32((lo & hi & alphaMask) == alphaMask);
    ptr += 16;
  }
  return count;
}

@inline function stereoCarries(word: u64): u64 {
  const leftSamples: u64 = 0x0000ffff0000ffff;
  const leftSigns: u64 = 0x0000800000008000;
  const bias: u64 = 0x00003fff00003fff;
  return ((word & leftSamples) ^ leftSigns) + bias;
}

export function activeLeft(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  const guardBits: u64 = 0x0001000000010000;
  let count: u32 = 0;
  while (blocks--) {
    const lo = load<u64>(ptr), hi = load<u64>(ptr, 8);
    count += u32(((stereoCarries(lo) | stereoCarries(hi)) & guardBits) != 0);
    ptr += 16;
  }
  return count;
}
