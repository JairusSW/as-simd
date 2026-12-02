@inline function count(p: usize, blocks: u32, sign: u64): u32 {
  let result: u32 = 0;
  while (blocks--) {
    const lo = load<u64>(p) & sign;
    const hi = load<u64>(p, 8) & sign;
    if (isDefined(AS_SIMD_SEPARATE_COUNTS)) result += u32(popcnt(lo) + popcnt(hi));
    else result += u32(popcnt(lo | (hi >> 1)));
    p += 16;
  }
  return result;
}
export function taggedBytes(p: usize, blocks: u32): u32 { return count(p, blocks, 0x8080808080808080); }
export function negativeSamples(p: usize, blocks: u32): u32 { return count(p, blocks, 0x8000800080008000); }
export function negativeWords(p: usize, blocks: u32): u32 { return count(p, blocks, 0x8000000080000000); }
export function negativeLongs(p: usize, blocks: u32): u32 { return count(p, blocks, 0x8000000000000000); }
