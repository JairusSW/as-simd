@inline function pcm(a: v128, b: v128): v128 {
  return i16x8.add_sat_s(a, b);
}

@inline function luma(a: v128, b: v128): v128 {
  return i8x16.add_sat_u(i8x16.avgr_u(a, b), i8x16.splat(24));
}

@inline function blend(a: v128, b: v128): v128 {
  return f32x4.add(f32x4.mul(a, f32x4.splat(0.75)), f32x4.mul(b, f32x4.splat(0.25)));
}

@inline function accumulate(acc: v128, value: v128, mode: i32): v128 {
  if (mode == 0) return i16x8.max_u(acc, i16x8.abs(value));
  if (mode == 1) return i32x4.add(acc, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value)));
  return f32x4.add(acc, value);
}

@inline function count(value: v128, mode: i32): u32 {
  if (mode == 0) return popcnt(i16x8.bitmask(i16x8.gt_u(i16x8.abs(value), i16x8.splat(32766))));
  if (mode == 1) return popcnt(i8x16.bitmask(i8x16.gt_u(value, i8x16.splat(<i8>191))));
  return popcnt(i32x4.bitmask(f32x4.gt(value, f32x4.splat(0.5))));
}

@inline function statistics(acc: v128, hits: u32, mode: i32): u64 {
  let summary: u32;
  if (mode == 0) {
    const halves = i16x8.max_u(acc, i16x8.shuffle(acc, acc, 4, 5, 6, 7, 0, 1, 2, 3));
    const pairs = i16x8.max_u(halves, i16x8.shuffle(halves, halves, 2, 3, 0, 1, 6, 7, 4, 5));
    summary = max(i16x8.extract_lane_u(pairs, 0), i16x8.extract_lane_u(pairs, 1));
  } else if (mode == 1) {
    summary = i32x4.extract_lane(acc, 0) + i32x4.extract_lane(acc, 1) +
      i32x4.extract_lane(acc, 2) + i32x4.extract_lane(acc, 3);
  } else {
    const sum = f32x4.extract_lane(acc, 0) + f32x4.extract_lane(acc, 1) +
      f32x4.extract_lane(acc, 2) + f32x4.extract_lane(acc, 3);
    summary = isNaN(sum) ? 0x7fc00000 : reinterpret<u32>(sum);
  }
  return u64(summary) | (u64(hits) << 32);
}

@inline function safe(dst: usize, a: usize, b: usize, blocks: u32): bool {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + bytes <= limit && u64(a) + bytes <= limit &&
    u64(b) + bytes <= limit && (dst <= a || u64(a) + bytes <= u64(dst)) &&
    (dst <= b || u64(b) + bytes <= u64(dst));
}

@inline function write(dst: usize, a: usize, b: usize, offset: usize, mode: i32): v128 {
  const x = v128.load(a + offset), y = v128.load(b + offset);
  const value = mode == 0 ? pcm(x, y) : mode == 1 ? luma(x, y) : blend(x, y);
  v128.store(dst + offset, value);
  return value;
}

@inline function handwritten(dst: usize, a: usize, b: usize, blocks: u32, mode: i32): u64 {
  let acc = i32x4.splat(0);
  let hits: u32 = 0;
  while (blocks >= 4) {
    const x0 = write(dst, a, b, 0, mode);
    const x1 = write(dst, a, b, 16, mode);
    const x2 = write(dst, a, b, 32, mode);
    const x3 = write(dst, a, b, 48, mode);
    acc = accumulate(acc, x0, mode);
    acc = accumulate(acc, x1, mode);
    acc = accumulate(acc, x2, mode);
    acc = accumulate(acc, x3, mode);
    hits += count(x0, mode) + count(x1, mode) + count(x2, mode) + count(x3, mode);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    const value = write(dst, a, b, 0, mode);
    acc = accumulate(acc, value, mode);
    hits += count(value, mode);
    dst += 16;
    a += 16;
    b += 16;
  }
  return statistics(acc, hits, mode);
}

export function pcmStatistics(dst: usize, a: usize, b: usize, blocks: u32): u64 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return handwritten(dst, a, b, blocks, 0);
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pcm(v128.load(a + offset), v128.load(b + offset)));
  }
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    peak = i16x8.max_u(peak, i16x8.abs(v128.load(dst + (usize(i) << 4))));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const abs = i16x8.abs(v128.load(dst + (usize(i) << 4)));
    hits += popcnt(i16x8.bitmask(i16x8.gt_u(abs, i16x8.splat(32766))));
  }
  return statistics(peak, hits, 0);
}

export function lumaStatistics(dst: usize, a: usize, b: usize, blocks: u32): u64 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return handwritten(dst, a, b, blocks, 1);
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, luma(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    sum = i32x4.add(sum, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value)));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    hits += popcnt(i8x16.bitmask(i8x16.gt_u(value, i8x16.splat(<i8>191))));
  }
  return statistics(sum, hits, 1);
}

export function floatStatistics(dst: usize, a: usize, b: usize, blocks: u32): u64 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return handwritten(dst, a, b, blocks, 2);
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, blend(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = f32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    sum = f32x4.add(sum, v128.load(dst + (usize(i) << 4)));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    hits += popcnt(i32x4.bitmask(f32x4.gt(value, f32x4.splat(0.5))));
  }
  return statistics(sum, hits, 2);
}
