// The search spans contain complete SIMD blocks. A miss returns the span size.
export function findControlByte(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  const end = start + (blocks << 4);
  let p = start;
  while (p < end) {
    const mask = i8x16.bitmask(i8x16.lt_u(v128.load(p), i8x16.splat(32)));
    if (mask) return u32(p - start) + ctz(mask);
    p += 16;
  }
  return u32(end - start);
}

export function findNegativePeak(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  const end = start + (blocks << 4);
  let p = start;
  while (p < end) {
    const mask = i16x8.bitmask(i16x8.ge_s(i16x8.splat(-30000), v128.load(p)));
    if (mask) return u32(p - start) + (ctz(mask) << 1);
    p += 16;
  }
  return u32(end - start);
}

export function findHighCounter(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  const end = start + (blocks << 4);
  let p = start;
  while (p < end) {
    const mask = i32x4.bitmask(i32x4.gt_u(v128.load(p), i32x4.splat(0xa0000000)));
    if (mask) return u32(p - start) + (ctz(mask) << 2);
    p += 16;
  }
  return u32(end - start);
}
