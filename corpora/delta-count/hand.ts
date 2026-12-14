@inline function storeMask(dst: usize, a: usize, b: usize, offset: usize): v128 {
  const delta = v128.xor(v128.load(a + offset), v128.load(b + offset));
  v128.store(dst + offset, delta);
  return i32x4.eq(delta, i32x4.splat(0));
}

@inline function deltaCount(dst: usize, a: usize, b: usize, blocks: u32, equal: bool): u32 {
  let total = i32x4.splat(0);
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (blocks >= 4 && u64(dst) + span <= limit && u64(a) + span <= limit && u64(b) + span <= limit) {
    while (blocks >= 4) {
      const first = i16x8.narrow_i32x4_s(storeMask(dst, a, b, 0), storeMask(dst, a, b, 16));
      const second = i16x8.narrow_i32x4_s(storeMask(dst, a, b, 32), storeMask(dst, a, b, 48));
      const packed = i8x16.narrow_i16x8_s(first, second);
      const full = i32x4.splat(-1);
      total = i32x4.sub(total, equal ? i32x4.eq(packed, full) : i32x4.ne(packed, full));
      dst += 64;
      a += 64;
      b += 64;
      blocks -= 4;
    }
  }
  let count = u32((i32x4.extract_lane(total, 0) + i32x4.extract_lane(total, 1)) +
    (i32x4.extract_lane(total, 2) + i32x4.extract_lane(total, 3)));
  while (blocks--) {
    const delta = v128.xor(v128.load(a), v128.load(b));
    v128.store(dst, delta);
    count += u32(equal ? !v128.any_true(delta) : v128.any_true(delta));
    dst += 16;
    a += 16;
    b += 16;
  }
  return count;
}

export function deltaChanged(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return deltaCount(dst, a, b, blocks, false);
}
export function deltaMatched(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  return deltaCount(dst, a, b, blocks, true);
}
