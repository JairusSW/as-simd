@inline function predicate(kind: i32, x: v128): v128 {
  if (kind == 0) return i8x16.lt_u(x, i8x16.splat(32));
  if (kind == 1) return i16x8.le_s(x, i16x8.splat(-30000));
  return i32x4.gt_u(x, i32x4.splat(0xa0000000));
}

@inline function test(kind: i32, x: v128): u32 {
  const match = predicate(kind, x);
  if (kind == 0) return i8x16.bitmask(match);
  if (kind == 1) return i16x8.bitmask(match);
  return i32x4.bitmask(match);
}

@inline function combine(kind: i32, a: v128, b: v128): v128 {
  if (kind == 0) return i8x16.min_u(a, b);
  if (kind == 1) return i16x8.min_s(a, b);
  return i32x4.max_u(a, b);
}

@inline function scan(kind: i32, start: usize, blocks: u32): u32 {
  const end = start + (blocks << 4);
  let p = start;
  if (p < end) {
    const mask = test(kind, v128.load(p));
    if (mask) return ctz(mask) << kind;
    p += 16;
  }
  if (p <= end && u64(end) <= (u64(memory.size()) << 16)) {
    while (end - p >= 64) {
      const a = combine(kind, v128.load(p), v128.load(p, 16));
      const b = combine(kind, v128.load(p, 32), v128.load(p, 48));
      if (v128.any_true(predicate(kind, combine(kind, a, b)))) break;
      p += 64;
    }
  }
  while (p < end) {
    const mask = test(kind, v128.load(p));
    if (mask) return u32(p - start) + (ctz(mask) << kind);
    p += 16;
  }
  return u32(end - start);
}

export function findControlByte(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  return scan(0, start, blocks);
}
export function findNegativePeak(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  return scan(1, start, blocks);
}
export function findHighCounter(dst: usize, start: usize, other: usize, blocks: u32): u32 {
  return scan(2, start, blocks);
}
