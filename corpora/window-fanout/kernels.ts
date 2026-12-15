@inline function render(a: v128, b: v128, mode: i32): v128 {
  if (mode == 0) return i8x16.add_sat_u(i8x16.avgr_u(a, b), i8x16.splat(24));
  if (mode == 1) return i16x8.add_sat_s(a, b);
  return i32x4.max_s(a, b);
}

@inline function low(a: v128, b: v128, c: v128, mode: i32): v128 {
  if (mode == 0) return i8x16.min_u(i8x16.min_u(a, b), c);
  if (mode == 1) return i16x8.min_s(i16x8.min_s(a, b), c);
  return i32x4.min_s(i32x4.min_s(a, b), c);
}

@inline function high(a: v128, b: v128, c: v128, mode: i32): v128 {
  if (mode == 0) return i8x16.max_u(i8x16.max_u(a, b), c);
  if (mode == 1) return i16x8.max_s(i16x8.max_s(a, b), c);
  return i32x4.max_s(i32x4.max_s(a, b), c);
}

@inline function shifted(a: v128, b: v128, shift: i32): v128 {
  if (shift == 1) return i8x16.shuffle(a, b, 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16);
  if (shift == 2) return i8x16.shuffle(a, b, 2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17);
  if (shift == 4) return i8x16.shuffle(a, b, 4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19);
  return i8x16.shuffle(a, b, 8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23);
}

@inline function neighbor(ptr: usize, mode: i32, second: bool): v128 {
  if (mode == 0) return second ? v128.load(ptr, 2) : v128.load(ptr, 1);
  if (mode == 1) return second ? v128.load(ptr, 4) : v128.load(ptr, 2);
  return second ? v128.load(ptr, 8) : v128.load(ptr, 4);
}

@inline function separate(a: u64, aSize: u64, b: u64, bSize: u64): bool {
  return a + aSize <= b || b + bSize <= a;
}

@inline function safe(lo: usize, hi: usize, mid: usize, a: usize, b: usize, blocks: u32, stride: i32): bool {
  const n = u64(blocks) << 4, padded = n + u64(stride * 2), limit = u64(memory.size()) << 16;
  return blocks >= 256 && u64(a) + n <= limit && u64(b) + n <= limit &&
    u64(lo) + n <= limit && u64(hi) + n <= limit && u64(mid) + padded <= limit &&
    separate(lo, n, hi, n) && separate(lo, n, mid, padded) && separate(hi, n, mid, padded) &&
    separate(lo, n, a, n) && separate(lo, n, b, n) && separate(hi, n, a, n) && separate(hi, n, b, n) &&
    (mid == a || separate(mid, n, a, n)) && (mid == b || separate(mid, n, b, n));
}

@inline function nextVector(lo: usize, hi: usize, mid: usize, a: usize, b: usize,
  current: v128, mode: i32, offset: usize): v128 {
  const stride = 1 << mode;
  const next = render(v128.load(a + offset + 16), v128.load(b + offset + 16), mode);
  v128.store(mid + offset + 16, next);
  const p = shifted(current, next, stride), q = shifted(current, next, stride * 2);
  v128.store(lo + offset, low(current, p, q, mode));
  v128.store(hi + offset, high(current, p, q, mode));
  return next;
}

@inline function hand(lo: usize, hi: usize, mid: usize, a: usize, b: usize, blocks: u32, mode: i32): void {
  let current = render(v128.load(a), v128.load(b), mode);
  v128.store(mid, current);
  let pending = blocks - 1;
  while (pending >= 8) {
    current = nextVector(lo, hi, mid, a, b, current, mode, 0);
    current = nextVector(lo, hi, mid, a, b, current, mode, 16);
    current = nextVector(lo, hi, mid, a, b, current, mode, 32);
    current = nextVector(lo, hi, mid, a, b, current, mode, 48);
    current = nextVector(lo, hi, mid, a, b, current, mode, 64);
    current = nextVector(lo, hi, mid, a, b, current, mode, 80);
    current = nextVector(lo, hi, mid, a, b, current, mode, 96);
    current = nextVector(lo, hi, mid, a, b, current, mode, 112);
    lo += 128; hi += 128; mid += 128; a += 128; b += 128;
    pending -= 8;
  }
  for (let i: u32 = 0; i < pending; ++i)
    current = nextVector(lo, hi, mid, a, b, current, mode, usize(i) << 4);
  const last = usize(pending) << 4;
  const p = neighbor(mid + last, mode, false), q = neighbor(mid + last, mode, true);
  v128.store(lo + last, low(current, p, q, mode));
  v128.store(hi + last, high(current, p, q, mode));
}

export function lumaEnvelope(lo: usize, hi: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && safe(lo, hi, mid, a, b, blocks, 1)) {
    hand(lo, hi, mid, a, b, blocks, 0);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mid + off, i8x16.add_sat_u(i8x16.avgr_u(v128.load(a + off), v128.load(b + off)), i8x16.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(lo + off, i8x16.min_u(i8x16.min_u(v128.load(mid + off), v128.load(mid + off, 1)), v128.load(mid + off, 2)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(hi + off, i8x16.max_u(i8x16.max_u(v128.load(mid + off), v128.load(mid + off, 1)), v128.load(mid + off, 2)));
  }
}

export function pcmEnvelope(lo: usize, hi: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && safe(lo, hi, mid, a, b, blocks, 2)) {
    hand(lo, hi, mid, a, b, blocks, 1);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mid + off, i16x8.add_sat_s(v128.load(a + off), v128.load(b + off)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(lo + off, i16x8.min_s(i16x8.min_s(v128.load(mid + off), v128.load(mid + off, 2)), v128.load(mid + off, 4)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(hi + off, i16x8.max_s(i16x8.max_s(v128.load(mid + off), v128.load(mid + off, 2)), v128.load(mid + off, 4)));
  }
}

export function depthEnvelope(lo: usize, hi: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && safe(lo, hi, mid, a, b, blocks, 4)) {
    hand(lo, hi, mid, a, b, blocks, 2);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mid + off, i32x4.max_s(v128.load(a + off), v128.load(b + off)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(lo + off, i32x4.min_s(i32x4.min_s(v128.load(mid + off), v128.load(mid + off, 4)), v128.load(mid + off, 8)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(hi + off, i32x4.max_s(i32x4.max_s(v128.load(mid + off), v128.load(mid + off, 4)), v128.load(mid + off, 8)));
  }
}
