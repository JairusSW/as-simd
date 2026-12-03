// Copy and checksum disjoint, in-bounds spans in one traversal. The caller
// reduces the accumulators modulo 65521 between Adler-32 chunks.
export function copyAndUpdate(dst: usize, src: usize, len: u32, a: u32, b: u32): u64 {
  let sums = i32x4.splat(0), weights = i32x4.splat(0), previous = i32x4.splat(0);
  let i: u32 = 0;
  while (len - i >= 16) {
    const value = v128.load(src + i);
    v128.store(dst + i, value);
    previous = i32x4.add(previous, sums);
    const pairs = i16x8.extadd_pairwise_i8x16_u(value);
    sums = i32x4.add(sums, i32x4.extadd_pairwise_i16x8_u(pairs));
    const low = i16x8.extend_low_i8x16_u(value), high = i16x8.extend_high_i8x16_u(value);
    weights = i32x4.add(weights, i32x4.add(
      i32x4.dot_i16x8_s(low, i16x8(16,15,14,13,12,11,10,9)),
      i32x4.dot_i16x8_s(high, i16x8(8,7,6,5,4,3,2,1))));
    i += 16;
  }
  const weighted = i32x4.add(weights, i32x4.shl(previous, 4));
  b += i * a + total(weighted);
  a += total(sums);
  for (; i < len; ++i) {
    const byte = load<u8>(src + i);
    store<u8>(dst + i, byte);
    a += byte;
    b += a;
  }
  return (u64(b) << 32) | a;
}
@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value,0) + i32x4.extract_lane(value,1) +
             i32x4.extract_lane(value,2) + i32x4.extract_lane(value,3));
}

// A successful result holds two residues below 65521, so its sign is clear.
export function tryCopyAndChecksum(dst: usize, src: usize, size: u32, a: u32, b: u32): i64 {
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + size, dstEnd = u64(dst) + size;
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return -1;
  let pos: u32 = 0;
  while (pos < size) {
    const len = min<u32>(size - pos, 5552);
    const pair = copyAndUpdate(dst + pos, src + pos, len, a, b);
    a = u32(pair) % 65521;
    b = u32(pair >> 32) % 65521;
    pos += len;
  }
  return (i64(b) << 32) | a;
}
