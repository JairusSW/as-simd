@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function safe(dst: usize, left: usize, right: usize, a: usize, b: usize, blocks: u32): bool {
  const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
  return u64(dst) + span <= limit && u64(left) + span <= limit && u64(right) + span <= limit &&
    u64(a) + span <= limit && u64(b) + span <= limit &&
    disjoint(dst, left, span) && disjoint(dst, right, span) && disjoint(left, right, span) &&
    disjoint(dst, a, span) && disjoint(dst, b, span) && disjoint(left, a, span) &&
    disjoint(left, b, span) && disjoint(right, a, span) && disjoint(right, b, span);
}

@inline function first(value: v128, audio: bool): v128 {
  return audio ? i16x8.min_s(i16x8.max_s(value, i16x8.splat(-16384)), i16x8.splat(16384))
    : i8x16.gt_u(value, i8x16.splat(i8(143)));
}

@inline function second(value: v128, audio: bool): v128 {
  return audio ? i16x8.add_sat_s(value, i16x8.splat(2048)) : i8x16.gt_u(value, i8x16.splat(i8(143)));
}

@inline function combine(a: v128, b: v128, audio: bool): v128 {
  return audio ? i16x8.add_sat_s(a, b) : v128.xor(a, b);
}

@inline function grouped(dst: usize, left: usize, right: usize, a: usize, b: usize, blocks: u32, audio: bool): void {
  let i: u32 = 0;
  for (; blocks - i >= 4; i += 4) {
    const offset = usize(i) << 4;
    const x0 = first(v128.load(a + offset), audio), y0 = second(v128.load(b + offset), audio);
    const x1 = first(v128.load(a + offset, 16), audio), y1 = second(v128.load(b + offset, 16), audio);
    const x2 = first(v128.load(a + offset, 32), audio), y2 = second(v128.load(b + offset, 32), audio);
    const x3 = first(v128.load(a + offset, 48), audio), y3 = second(v128.load(b + offset, 48), audio);
    v128.store(left + offset, x0);
    v128.store(left + offset, x1, 16);
    v128.store(left + offset, x2, 32);
    v128.store(left + offset, x3, 48);
    v128.store(right + offset, y0);
    v128.store(right + offset, y1, 16);
    v128.store(right + offset, y2, 32);
    v128.store(right + offset, y3, 48);
    v128.store(dst + offset, combine(x0, y0, audio));
    v128.store(dst + offset, combine(x1, y1, audio), 16);
    v128.store(dst + offset, combine(x2, y2, audio), 32);
    v128.store(dst + offset, combine(x3, y3, audio), 48);
  }
  for (; i < blocks; i++) {
    const offset = usize(i) << 4;
    const x = first(v128.load(a + offset), audio);
    const y = second(v128.load(b + offset), audio);
    v128.store(left + offset, x);
    v128.store(right + offset, y);
    v128.store(dst + offset, combine(x, y, audio));
  }
}

export function stereoLevelMix(dst: usize, left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && blocks >= 8 && safe(dst, left, right, a, b, blocks)) {
    grouped(dst, left, right, a, b, blocks, true);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    const value = i16x8.max_s(v128.load(a + offset), i16x8.splat(-16384));
    v128.store(left + offset, i16x8.min_s(value, i16x8.splat(16384)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(right + offset, i16x8.add_sat_s(v128.load(b + offset), i16x8.splat(2048)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(left + offset), v128.load(right + offset)));
  }
}

export function frameHighlightChanges(dst: usize, left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && blocks >= 8 && safe(dst, left, right, a, b, blocks)) {
    grouped(dst, left, right, a, b, blocks, false);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(left + offset, i8x16.gt_u(v128.load(a + offset), i8x16.splat(i8(143))));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(right + offset, i8x16.gt_u(v128.load(b + offset), i8x16.splat(i8(143))));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(left + offset), v128.load(right + offset)));
  }
}
