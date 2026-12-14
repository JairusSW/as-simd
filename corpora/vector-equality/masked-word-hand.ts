// Share one mask across the two words in a record. Keep a complete
// scalar iteration so short inputs and exact trapping spans agree.
@inline function matches(a: usize, b: usize): u32 {
  const low = load<u64>(a) ^ load<u64>(b);
  const high = load<u64>(a, 8) ^ load<u64>(b, 8);
  return u32((low | high) == 0);
}

@inline function count(a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0;
  while (n--) {
    result += matches(a, b);
    a += 16;
    b += 16;
  }
  return result;
}

export function bytes(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function words(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function pixels(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }
export function ids(_: usize, a: usize, b: usize, n: u32): u32 { return count(a, b, n); }

@inline function tagMatch(a: usize, offset: usize = 0): u32 {
  const pattern: u64 = 0xdc00d800dc00d800;
  const low = load<u64>(a + offset) ^ pattern;
  const high = load<u64>(a + offset, 8) ^ pattern;
  return u32(((low | high) & 0xfc00fc00fc00fc00) == 0);
}

export function surrogateGroups(a: usize, n: u32): u32 {
  let result: u32 = 0;
  if (n >= 8 && u64(a) + u64(n) * 16 <= (u64(memory.size()) << 16)) {
    while (n >= 8) {
      const p = tagMatch(a) + tagMatch(a, 16), q = tagMatch(a, 32) + tagMatch(a, 48);
      const r = tagMatch(a, 64) + tagMatch(a, 80), s = tagMatch(a, 96) + tagMatch(a, 112);
      result += (p + q) + (r + s);
      n -= 8;
      a += 128;
    }
  }
  while (n--) {
    result += tagMatch(a);
    a += 16;
  }
  return result;
}
