// The padded rendered row is also an output. The caller supplies the
// bytes after the row for the right edge of the filter.
@inline function render(a: v128, b: v128, mode: i32): v128 {
  if (mode == 0) return i8x16.add_sat_u(i8x16.avgr_u(a, b), i8x16.splat(24));
  if (mode == 1) return i16x8.add_sat_s(a, b);
  return i32x4.max_s(a, b);
}

@inline function window(a: v128, b: v128, c: v128, mode: i32): v128 {
  if (mode == 0) return i8x16.max_u(i8x16.max_u(a, b), c);
  if (mode == 1) return i16x8.max_s(i16x8.max_s(a, b), c);
  return i32x4.min_s(i32x4.min_s(a, b), c);
}

@inline function step(mode: i32): i32 {
  return 1 << mode;
}

@inline function reload(mid: usize, offset: usize, mode: i32): v128 {
  if (mode == 0) return window(v128.load(mid + offset), v128.load(mid + offset, 1), v128.load(mid + offset, 2), mode);
  if (mode == 1) return window(v128.load(mid + offset), v128.load(mid + offset, 2), v128.load(mid + offset, 4), mode);
  return window(v128.load(mid + offset), v128.load(mid + offset, 4), v128.load(mid + offset, 8), mode);
}

@inline function forward(a: v128, b: v128, mode: i32): v128 {
  const shift1 = i8x16.shuffle(a, b, 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16);
  const shift2 = i8x16.shuffle(a, b, 2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17);
  if (mode == 0) return window(a, shift1, shift2, mode);
  const shift4 = i8x16.shuffle(a, b, 4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19);
  if (mode == 1) return window(a, shift2, shift4, mode);
  const shift8 = i8x16.shuffle(a, b, 8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23);
  return window(a, shift4, shift8, mode);
}

@inline function disjoint(a: u64, aEnd: u64, b: u64, bEnd: u64): bool {
  return aEnd <= b || bEnd <= a;
}

@inline function permitted(dst: usize, mid: usize, a: usize, b: usize, blocks: u32, mode: i32): bool {
  const bytes = u64(blocks) << 4, limit = u64(memory.size()) << 16;
  const dEnd = u64(dst) + bytes, mEnd = u64(mid) + bytes;
  const haloEnd = mEnd + u64(step(mode) << 1), aEnd = u64(a) + bytes, bEnd = u64(b) + bytes;
  return blocks >= (HAND == 2 ? 256 : 2) && dEnd <= limit && haloEnd <= limit && aEnd <= limit && bEnd <= limit &&
    disjoint(mid, haloEnd, dst, dEnd) && disjoint(a, aEnd, dst, dEnd) && disjoint(b, bEnd, dst, dEnd) &&
    (mid == a || disjoint(mid, mEnd, a, aEnd)) && (mid == b || disjoint(mid, mEnd, b, bEnd));
}

@inline function one(dst: usize, mid: usize, a: usize, b: usize, current: v128, mode: i32, offset: usize): v128 {
  const next = render(v128.load(a + offset + 16), v128.load(b + offset + 16), mode);
  v128.store(mid + offset + 16, next);
  v128.store(dst + offset, forward(current, next, mode));
  return next;
}

@inline function filter(dst: usize, mid: usize, a: usize, b: usize, blocks: u32, mode: i32): void {
  let current = render(v128.load(a), v128.load(b), mode);
  v128.store(mid, current);
  if (HAND == 2) {
    let remaining = blocks - 1;
    while (remaining >= 8) {
      const c1 = one(dst, mid, a, b, current, mode, 0);
      const c2 = one(dst, mid, a, b, c1, mode, 16);
      const c3 = one(dst, mid, a, b, c2, mode, 32);
      const c4 = one(dst, mid, a, b, c3, mode, 48);
      const c5 = one(dst, mid, a, b, c4, mode, 64);
      const c6 = one(dst, mid, a, b, c5, mode, 80);
      const c7 = one(dst, mid, a, b, c6, mode, 96);
      current = one(dst, mid, a, b, c7, mode, 112);
      dst += 128;
      mid += 128;
      a += 128;
      b += 128;
      remaining -= 8;
    }
    blocks = remaining + 1;
  }
  for (let i: u32 = 1; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const next = render(v128.load(a + offset), v128.load(b + offset), mode);
    v128.store(mid + offset, next);
    v128.store(dst + offset - 16, forward(current, next, mode));
    current = next;
  }
  const last = usize(blocks - 1) << 4;
  v128.store(dst + last, reload(mid, last, mode));
}

export function lumaWindow(dst: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && permitted(dst, mid, a, b, blocks, 0)) {
    filter(dst, mid, a, b, blocks, 0);
    return;
  }
  const bias = i8x16.splat(24);
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(mid + offset, i8x16.add_sat_u(i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)), bias));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.max_u(i8x16.max_u(v128.load(mid + offset), v128.load(mid + offset, 1)),
      v128.load(mid + offset, 2)));
  }
}

export function pcmPeakWindow(dst: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && permitted(dst, mid, a, b, blocks, 1)) {
    filter(dst, mid, a, b, blocks, 1);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(mid + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.max_s(i16x8.max_s(v128.load(mid + offset), v128.load(mid + offset, 2)),
      v128.load(mid + offset, 4)));
  }
}

export function depthWindow(dst: usize, mid: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && permitted(dst, mid, a, b, blocks, 2)) {
    filter(dst, mid, a, b, blocks, 2);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(mid + offset, i32x4.max_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i32x4.min_s(i32x4.min_s(v128.load(mid + offset), v128.load(mid + offset, 4)),
      v128.load(mid + offset, 8)));
  }
}
