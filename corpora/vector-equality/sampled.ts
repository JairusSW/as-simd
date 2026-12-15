// Compare one field from each packed record. The other fields may differ.
@inline function sampled(a: v128, b: v128, kind: i32): bool {
  if (kind == 0) return i32x4.bitmask(i8x16.eq(a, b)) == 15; // RGBA alpha
  if (kind == 1) return i32x4.bitmask(i16x8.eq(a, b)) == 15; // 16-bit depth in a 32-bit sample
  if (kind == 2) return i64x2.bitmask(i32x4.eq(a, b)) == 3; // timestamp in an 8-byte record
  return i16x8.bitmask(i8x16.eq(a, b)) == 255; // upper byte of each UTF-16 unit
}

@inline function count(a: usize, b: usize, blocks: u32, kind: i32): u32 {
  const bits = kind == 0 ? u64(0xff000000ff000000) : kind == 1 ? u64(0xffff0000ffff0000) :
    kind == 2 ? u64(0xffffffff00000000) : u64(0xff00ff00ff00ff00);
  let result: u32 = 0;
  while (blocks--) {
    if (HAND) {
      const lo = load<u64>(a) ^ load<u64>(b);
      const hi = load<u64>(a, 8) ^ load<u64>(b, 8);
      result += u32(((lo | hi) & bits) == 0);
    } else {
      result += u32(sampled(v128.load(a), v128.load(b), kind));
    }
    a += 16;
    b += 16;
  }
  return result;
}

export function alpha(_: usize, a: usize, b: usize, blocks: u32): u32 { return count(a, b, blocks, 0); }
export function depth(_: usize, a: usize, b: usize, blocks: u32): u32 { return count(a, b, blocks, 1); }
export function timestamp(_: usize, a: usize, b: usize, blocks: u32): u32 { return count(a, b, blocks, 2); }
export function codeUnitPage(_: usize, a: usize, b: usize, blocks: u32): u32 { return count(a, b, blocks, 3); }
