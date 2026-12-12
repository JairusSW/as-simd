@inline function seed(a: v128, b: v128, audio: bool): v128 {
  return audio ? i16x8.add_sat_s(a, b) : i8x16.avgr_u(a, b);
}

@inline function lower(value: v128, audio: bool): v128 {
  return audio ? i16x8.min_s(value, i16x8.splat(8192)) : i8x16.gt_u(value, i8x16.splat(96));
}

@inline function upper(value: v128, audio: bool): v128 {
  return audio ? i16x8.max_s(value, i16x8.splat(-8192)) : i8x16.gt_u(value, i8x16.splat(i8(159)));
}

@inline function merge(low: v128, high: v128, audio: bool): v128 {
  return audio ? i16x8.sub_sat_s(high, low) : v128.andnot(low, high);
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function safe(dst: usize, mid: usize, lo: usize, hi: usize, a: usize, b: usize, blocks: u32): bool {
  const span = u64(blocks) << 4, limit = u64(memory.size()) << 16;
  return u64(dst) + span <= limit && u64(mid) + span <= limit &&
    u64(lo) + span <= limit && u64(hi) + span <= limit &&
    u64(a) + span <= limit && u64(b) + span <= limit &&
    disjoint(dst, mid, span) && disjoint(dst, lo, span) && disjoint(dst, hi, span) &&
    disjoint(mid, lo, span) && disjoint(mid, hi, span) && disjoint(lo, hi, span) &&
    disjoint(dst, a, span) && disjoint(dst, b, span) && disjoint(mid, a, span) &&
    disjoint(mid, b, span) && disjoint(lo, a, span) && disjoint(lo, b, span) &&
    disjoint(hi, a, span) && disjoint(hi, b, span);
}

@inline function grouped(
  dst: usize, mid: usize, lo: usize, hi: usize, a: usize, b: usize, blocks: u32, audio: bool,
): void {
  let i: u32 = 0;
  for (; blocks - i >= 4; i += 4) {
    const p = usize(i) << 4;
    const m0 = seed(v128.load(a + p), v128.load(b + p), audio);
    const m1 = seed(v128.load(a + p, 16), v128.load(b + p, 16), audio);
    const m2 = seed(v128.load(a + p, 32), v128.load(b + p, 32), audio);
    const m3 = seed(v128.load(a + p, 48), v128.load(b + p, 48), audio);
    v128.store(mid + p, m0);
    v128.store(mid + p, m1, 16);
    v128.store(mid + p, m2, 32);
    v128.store(mid + p, m3, 48);
    const l0 = lower(m0, audio), l1 = lower(m1, audio), l2 = lower(m2, audio), l3 = lower(m3, audio);
    v128.store(lo + p, l0);
    v128.store(lo + p, l1, 16);
    v128.store(lo + p, l2, 32);
    v128.store(lo + p, l3, 48);
    const h0 = upper(m0, audio), h1 = upper(m1, audio), h2 = upper(m2, audio), h3 = upper(m3, audio);
    v128.store(hi + p, h0);
    v128.store(hi + p, h1, 16);
    v128.store(hi + p, h2, 32);
    v128.store(hi + p, h3, 48);
    v128.store(dst + p, merge(l0, h0, audio));
    v128.store(dst + p, merge(l1, h1, audio), 16);
    v128.store(dst + p, merge(l2, h2, audio), 32);
    v128.store(dst + p, merge(l3, h3, audio), 48);
  }
  for (; i < blocks; i++) {
    const p = usize(i) << 4;
    const m = seed(v128.load(a + p), v128.load(b + p), audio);
    const l = lower(m, audio), h = upper(m, audio);
    v128.store(mid + p, m);
    v128.store(lo + p, l);
    v128.store(hi + p, h);
    v128.store(dst + p, merge(l, h, audio));
  }
}

export function stereoClippingBands(
  dst: usize, mid: usize, lo: usize, hi: usize, a: usize, b: usize, blocks: u32,
): void {
  if (HAND && blocks >= 8 && safe(dst, mid, lo, hi, a, b, blocks)) {
    grouped(dst, mid, lo, hi, a, b, blocks, true);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(mid + p, i16x8.add_sat_s(v128.load(a + p), v128.load(b + p)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(lo + p, i16x8.min_s(v128.load(mid + p), i16x8.splat(8192)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(hi + p, i16x8.max_s(v128.load(mid + p), i16x8.splat(-8192)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(dst + p, i16x8.sub_sat_s(v128.load(hi + p), v128.load(lo + p)));
  }
}

export function frameExposureBand(
  dst: usize, mid: usize, lo: usize, hi: usize, a: usize, b: usize, blocks: u32,
): void {
  if (HAND && blocks >= 8 && safe(dst, mid, lo, hi, a, b, blocks)) {
    grouped(dst, mid, lo, hi, a, b, blocks, false);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(mid + p, i8x16.avgr_u(v128.load(a + p), v128.load(b + p)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(lo + p, i8x16.gt_u(v128.load(mid + p), i8x16.splat(96)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(hi + p, i8x16.gt_u(v128.load(mid + p), i8x16.splat(i8(159))));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const p = usize(i) << 4;
    v128.store(dst + p, v128.andnot(v128.load(lo + p), v128.load(hi + p)));
  }
}
