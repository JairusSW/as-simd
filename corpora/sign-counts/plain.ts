// Count tagged bytes, negative PCM samples, and signed words in a record stream.
@inline function count<T>(p: usize, blocks: u32): u32 {
  let result: u32 = 0;
  while (blocks--) {
    result += popcnt(v128.bitmask<T>(v128.load(p)));
    p += 16;
  }
  return result;
}
export function taggedBytes(p: usize, blocks: u32): u32 { return count<i8>(p, blocks); }
export function negativeSamples(p: usize, blocks: u32): u32 { return count<i16>(p, blocks); }
export function negativeWords(p: usize, blocks: u32): u32 { return count<i32>(p, blocks); }
export function negativeLongs(p: usize, blocks: u32): u32 { return count<i64>(p, blocks); }
