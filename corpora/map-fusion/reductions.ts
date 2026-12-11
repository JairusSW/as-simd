@inline function audio(a: v128, b: v128): v128 {
  return i16x8.add_sat_s(a, b);
}

@inline function image(a: v128, b: v128): v128 {
  return i8x16.add_sat_u(i8x16.avgr_u(a, b), i8x16.splat(24));
}

@inline function blend(a: v128, b: v128): v128 {
  return f32x4.add(f32x4.mul(a, f32x4.splat(0.75)), f32x4.mul(b, f32x4.splat(0.25)));
}

@inline function bias(value: v128): v128 { return f32x4.add(value, f32x4.splat(0.125)); }

@inline function sumWords(words: v128): u32 {
  return i32x4.extract_lane(words, 0) + i32x4.extract_lane(words, 1) +
    i32x4.extract_lane(words, 2) + i32x4.extract_lane(words, 3);
}

@inline function reducePeak(peak: v128): u32 {
  const halves = i16x8.max_u(peak, i16x8.shuffle(peak, peak, 4, 5, 6, 7, 0, 1, 2, 3));
  const pairs = i16x8.max_u(halves, i16x8.shuffle(halves, halves, 2, 3, 0, 1, 6, 7, 4, 5));
  return max(i16x8.extract_lane_u(pairs, 0), i16x8.extract_lane_u(pairs, 1));
}

@inline function reduceFloat(sum: v128): f32 {
  return f32x4.extract_lane(sum, 0) + f32x4.extract_lane(sum, 1) +
    f32x4.extract_lane(sum, 2) + f32x4.extract_lane(sum, 3);
}

@inline function safe(dst: usize, a: usize, b: usize, blocks: u32): bool {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(dst) + bytes <= limit && u64(a) + bytes <= limit &&
    u64(b) + bytes <= limit && (dst <= a || u64(a) + bytes <= u64(dst)) &&
    (dst <= b || u64(b) + bytes <= u64(dst));
}

@inline function step(dst: usize, a: usize, b: usize, offset: usize, acc: v128, mode: i32): v128 {
  const x = v128.load(a + offset), y = v128.load(b + offset);
  const mapped = mode == 0 ? audio(x, y) : mode == 1 ? image(x, y) : bias(blend(x, y));
  v128.store(dst + offset, mapped);
  if (mode == 0) return i16x8.max_u(acc, i16x8.abs(mapped));
  if (mode == 1) return i32x4.add(acc, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(mapped)));
  return f32x4.add(acc, mapped);
}

@inline function handwritten(dst: usize, a: usize, b: usize, blocks: u32, mode: i32): v128 {
  let acc = i32x4.splat(0);
  while (blocks >= 4) {
    acc = step(dst, a, b, 0, acc, mode);
    acc = step(dst, a, b, 16, acc, mode);
    acc = step(dst, a, b, 32, acc, mode);
    acc = step(dst, a, b, 48, acc, mode);
    dst += 64; a += 64; b += 64; blocks -= 4;
  }
  while (blocks--) {
    acc = step(dst, a, b, 0, acc, mode);
    dst += 16; a += 16; b += 16;
  }
  return acc;
}

export function pcmMixPeak(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return reducePeak(handwritten(dst, a, b, blocks, 0));
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, audio(v128.load(a + offset), v128.load(b + offset)));
  }
  let peak = i16x8.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    peak = i16x8.max_u(peak, i16x8.abs(value));
  }
  return reducePeak(peak);
}

export function lumaBlendSum(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return sumWords(handwritten(dst, a, b, blocks, 1));
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, image(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    sum = i32x4.add(sum, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value)));
  }
  return sumWords(sum);
}

export function floatBlendSum(dst: usize, a: usize, b: usize, blocks: u32): f32 {
  if (HANDWRITTEN && safe(dst, a, b, blocks)) return reduceFloat(handwritten(dst, a, b, blocks, 2));
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, blend(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, bias(v128.load(dst + offset)));
  }
  let sum = f32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    sum = f32x4.add(sum, v128.load(dst + (usize(i) << 4)));
  }
  return reduceFloat(sum);
}
