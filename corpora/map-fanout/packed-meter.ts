@inline function disjointOrBackward(dst: usize, src: usize, groups: u32, shift: i32): bool {
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + (u64(groups) << shift);
  return u64(dst) + (u64(groups) << 4) <= limit && srcEnd <= limit &&
    (dst <= src || srcEnd <= u64(dst));
}

@inline function pcmCodes(input: v128): v128 {
  let scaled = f32x4.mul(input, f32x4.splat(32768));
  if (!HAND) scaled = f32x4.min(f32x4.max(scaled, f32x4.splat(-32768)), f32x4.splat(32767));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(scaled));
}

@inline function luminanceCodes(input: v128): v128 {
  let scaled = f32x4.mul(input, f32x4.splat(255));
  if (!HAND) scaled = f32x4.min(f32x4.max(scaled, f32x4.splat(0)), f32x4.splat(255));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(scaled));
}

@inline function renderPCM(src: usize): v128 {
  return i16x8.narrow_i32x4_s(pcmCodes(v128.load(src)), pcmCodes(v128.load(src, 16)));
}

@inline function renderLuma(src: usize): v128 {
  const lo = i16x8.narrow_i32x4_s(luminanceCodes(v128.load(src)), luminanceCodes(v128.load(src, 16)));
  const hi = i16x8.narrow_i32x4_s(luminanceCodes(v128.load(src, 32)), luminanceCodes(v128.load(src, 48)));
  return i8x16.narrow_i16x8_u(lo, hi);
}

@inline function hitsPCM(packed: v128): u32 {
  return popcnt(i16x8.bitmask(i16x8.gt_u(i16x8.abs(packed), i16x8.splat(32766))));
}

@inline function hitsLuma(packed: v128): u32 {
  return popcnt(i8x16.bitmask(i8x16.eq(packed, i8x16.splat(-1))));
}

@inline function peakPCM(packed: v128, hits: u32): u64 {
  const halves = i16x8.max_u(packed, i16x8.shuffle(packed, packed, 4, 5, 6, 7, 0, 1, 2, 3));
  const pairs = i16x8.max_u(halves, i16x8.shuffle(halves, halves, 2, 3, 0, 1, 6, 7, 4, 5));
  return u64(hits) << 32 | u64(max(i16x8.extract_lane_u(pairs, 0), i16x8.extract_lane_u(pairs, 1)));
}

@inline function sumLuma(words: v128, hits: u32): u64 {
  return u64(hits) << 32 | u64(u32(i32x4.extract_lane(words, 0) + i32x4.extract_lane(words, 1) +
    i32x4.extract_lane(words, 2) + i32x4.extract_lane(words, 3)));
}

// Return the count of magnitudes at or above 32767 and the peak magnitude.
export function pcmMeter(dst: usize, src: usize, unused: usize, blocks: u32): u64 {
  const groups = blocks >> 1;
  if (HAND && disjointOrBackward(dst, src, groups, 5)) {
    let peak = i16x8.splat(0), hits: u32 = 0, i: u32 = 0;
    for (; groups - i >= 4; i += 4) {
      const read = src + (usize(i) << 5), write = dst + (usize(i) << 4);
      const a = renderPCM(read), b = renderPCM(read + 32), c = renderPCM(read + 64), d = renderPCM(read + 96);
      v128.store(write, a); v128.store(write, b, 16); v128.store(write, c, 32); v128.store(write, d, 48);
      peak = i16x8.max_u(peak, i16x8.max_u(i16x8.max_u(i16x8.abs(a), i16x8.abs(b)), i16x8.max_u(i16x8.abs(c), i16x8.abs(d))));
      hits += hitsPCM(a) + hitsPCM(b) + hitsPCM(c) + hitsPCM(d);
    }
    for (; i < groups; ++i) {
      const value = renderPCM(src + (usize(i) << 5));
      v128.store(dst + (usize(i) << 4), value);
      peak = i16x8.max_u(peak, i16x8.abs(value));
      hits += hitsPCM(value);
    }
    return peakPCM(peak, hits);
  }
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(dst + (usize(i) << 4), renderPCM(src + (usize(i) << 5)));
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < groups; ++i)
    peak = i16x8.max_u(peak, i16x8.abs(v128.load(dst + (usize(i) << 4))));
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i)
    hits += hitsPCM(v128.load(dst + (usize(i) << 4)));
  return peakPCM(peak, hits);
}

@inline function lumaWords(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
}

// Return white-pixel count in the high word and the modulo-2^32 luma sum in the low word.
export function lumaMeter(dst: usize, src: usize, unused: usize, blocks: u32): u64 {
  const groups = blocks >> 2;
  if (HAND && disjointOrBackward(dst, src, groups, 6)) {
    let words = i32x4.splat(0), hits: u32 = 0, i: u32 = 0;
    for (; groups - i >= 4; i += 4) {
      const read = src + (usize(i) << 6), write = dst + (usize(i) << 4);
      const a = renderLuma(read), b = renderLuma(read + 64), c = renderLuma(read + 128), d = renderLuma(read + 192);
      v128.store(write, a); v128.store(write, b, 16); v128.store(write, c, 32); v128.store(write, d, 48);
      const lo = i16x8.add(i16x8.extadd_pairwise_i8x16_u(a), i16x8.extadd_pairwise_i8x16_u(b));
      const hi = i16x8.add(i16x8.extadd_pairwise_i8x16_u(c), i16x8.extadd_pairwise_i8x16_u(d));
      words = i32x4.add(words, i32x4.extadd_pairwise_i16x8_u(i16x8.add(lo, hi)));
      hits += hitsLuma(a) + hitsLuma(b) + hitsLuma(c) + hitsLuma(d);
    }
    for (; i < groups; ++i) {
      const value = renderLuma(src + (usize(i) << 6));
      v128.store(dst + (usize(i) << 4), value);
      words = i32x4.add(words, lumaWords(value));
      hits += hitsLuma(value);
    }
    return sumLuma(words, hits);
  }
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(dst + (usize(i) << 4), renderLuma(src + (usize(i) << 6)));
  let words = i32x4.splat(0);
  for (let i: u32 = 0; i < groups; ++i)
    words = i32x4.add(words, lumaWords(v128.load(dst + (usize(i) << 4))));
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i)
    hits += hitsLuma(v128.load(dst + (usize(i) << 4)));
  return sumLuma(words, hits);
}
