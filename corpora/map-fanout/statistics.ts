@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function safe(dst: usize, mids: usize, a: usize, b: usize, blocks: u32): bool {
  const span = u64(blocks) << 4, capacity = u64(memory.size()) << 16;
  return u64(dst) + span <= capacity && u64(mids) + span <= capacity &&
    u64(a) + span <= capacity && u64(b) + span <= capacity &&
    disjoint(dst, mids, span) && disjoint(dst, a, span) && disjoint(dst, b, span) &&
    disjoint(mids, a, span) && disjoint(mids, b, span);
}

@inline function adjusted(x: v128, pcm: bool): v128 {
  return pcm ? i16x8.add_sat_s(x, i16x8.splat(1024)) : i16x8.add_sat_u(x, i16x8.splat(1024));
}

@inline function combined(x: v128, y: v128, pcm: bool): v128 {
  return pcm ? i16x8.add_sat_s(x, y) : i16x8.avgr_u(x, y);
}

@inline function magnitude(x: v128, pcm: bool): v128 {
  return pcm ? i16x8.abs(x) : x;
}

@inline function count(x: v128, pcm: bool): u32 {
  return popcnt(i16x8.bitmask(i16x8.gt_u(x, i16x8.splat(pcm ? 32766 : i16(49999)))));
}

@inline function finish(peak: v128, hits: u32): u64 {
  const halves = i16x8.max_u(peak, i16x8.shuffle(peak, peak, 4, 5, 6, 7, 0, 1, 2, 3));
  const pairs = i16x8.max_u(halves, i16x8.shuffle(halves, halves, 2, 3, 0, 1, 6, 7, 4, 5));
  return u64(max(i16x8.extract_lane_u(pairs, 0), i16x8.extract_lane_u(pairs, 1))) | u64(hits) << 32;
}

@inline function handwritten(dst: usize, mids: usize, a: usize, b: usize, blocks: u32, pcm: bool): u64 {
  let peak = i16x8.splat(0), hits: u32 = 0;
  for (; blocks >= 4; blocks -= 4) {
    const m0 = adjusted(v128.load(a), pcm), m1 = adjusted(v128.load(a, 16), pcm);
    const m2 = adjusted(v128.load(a, 32), pcm), m3 = adjusted(v128.load(a, 48), pcm);
    const v0 = combined(m0, v128.load(b), pcm), v1 = combined(m1, v128.load(b, 16), pcm);
    const v2 = combined(m2, v128.load(b, 32), pcm), v3 = combined(m3, v128.load(b, 48), pcm);
    v128.store(mids, m0);
    v128.store(mids, m1, 16);
    v128.store(mids, m2, 32);
    v128.store(mids, m3, 48);
    v128.store(dst, v0);
    v128.store(dst, v1, 16);
    v128.store(dst, v2, 32);
    v128.store(dst, v3, 48);
    const x0 = magnitude(v0, pcm), x1 = magnitude(v1, pcm), x2 = magnitude(v2, pcm), x3 = magnitude(v3, pcm);
    peak = i16x8.max_u(peak, i16x8.max_u(i16x8.max_u(x0, x1), i16x8.max_u(x2, x3)));
    hits += count(x0, pcm) + count(x1, pcm) + count(x2, pcm) + count(x3, pcm);
    dst += 64; mids += 64; a += 64; b += 64;
  }
  for (; blocks > 0; blocks--) {
    const mid = adjusted(v128.load(a), pcm);
    const value = combined(mid, v128.load(b), pcm);
    v128.store(mids, mid);
    v128.store(dst, value);
    const x = magnitude(value, pcm);
    peak = i16x8.max_u(peak, x);
    hits += count(x, pcm);
    dst += 16; mids += 16; a += 16; b += 16;
  }
  return finish(peak, hits);
}

export function pcmMixStatistics(dst: usize, mids: usize, a: usize, b: usize, blocks: u32): u64 {
  if (HAND && blocks >= 8 && safe(dst, mids, a, b, blocks)) return handwritten(dst, mids, a, b, blocks, true);
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mids + off, i16x8.add_sat_s(v128.load(a + off), i16x8.splat(1024)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(dst + off, i16x8.add_sat_s(v128.load(mids + off), v128.load(b + off)));
  }
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    peak = i16x8.max_u(peak, i16x8.abs(v128.load(dst + (usize(i) << 4))));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = i16x8.abs(v128.load(dst + (usize(i) << 4)));
    hits += popcnt(i16x8.bitmask(i16x8.gt_u(value, i16x8.splat(32766))));
  }
  return finish(peak, hits);
}

export function lumaBlendStatistics(dst: usize, mids: usize, a: usize, b: usize, blocks: u32): u64 {
  if (HAND && blocks >= 8 && safe(dst, mids, a, b, blocks)) return handwritten(dst, mids, a, b, blocks, false);
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(mids + off, i16x8.add_sat_u(v128.load(a + off), i16x8.splat(1024)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const off = usize(i) << 4;
    v128.store(dst + off, i16x8.avgr_u(v128.load(mids + off), v128.load(b + off)));
  }
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    peak = i16x8.max_u(peak, v128.load(dst + (usize(i) << 4)));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    hits += popcnt(i16x8.bitmask(i16x8.gt_u(value, i16x8.splat(i16(49999)))));
  }
  return finish(peak, hits);
}
