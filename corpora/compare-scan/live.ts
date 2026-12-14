// Report both cursor addresses on early return and after the loop. The
// caller can use them for the unchanged prefix and subsequent patching.
export function resume(a: usize, b: usize, end: usize): u64 {
  while (a < end) {
    if (v128.any_true(v128.xor(v128.load(a), v128.load(b)))) return u64(a) << 32 | b;
    a += 16;
    b += 16;
  }
  return u64(a) << 32 | b;
}

export function rememberLast(a: usize, b: usize, end: usize): u32 {
  let lastA = i32x4.splat(0), lastB = i32x4.splat(0);
  while (a < end) {
    lastA = v128.load(a);
    lastB = v128.load(b);
    if (!i32x4.all_true(i32x4.eq(lastA, lastB)))
      return u32(i8x16.extract_lane_u(lastA, 0)) | (u32(i8x16.extract_lane_u(lastB, 0)) << 8);
    a += 16;
    b += 16;
  }
  return u32(i8x16.extract_lane_u(lastA, 0)) | (u32(i8x16.extract_lane_u(lastB, 0)) << 8);
}

// One equal halfword in each i32 lane suffices for all_true in this loop.
export function widerReduction(a: usize, b: usize, end: usize): usize {
  while (a < end) {
    if (!i32x4.all_true(i16x8.eq(v128.load(a), v128.load(b)))) return a;
    a += 16;
    b += 16;
  }
  return a;
}
