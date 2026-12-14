const FIRST: u64 = 0xff51afd7ed558ccd;
const SECOND: u64 = 0xc4ceb9fe1a85ec53;

@inline function digest(value: v128): v128 {
  const a = i64x2.mul(v128.xor(value, i64x2.shr_u(value, 33)), i64x2.splat(FIRST));
  const b = i64x2.mul(v128.xor(a, i64x2.shr_u(a, 33)), i64x2.splat(SECOND));
  return v128.xor(b, i64x2.shr_u(b, 33));
}

@inline function digestWord(value: u64): u64 {
  const a = (value ^ (value >> 33)) * FIRST;
  const b = (a ^ (a >> 33)) * SECOND;
  return b ^ (b >> 33);
}

@inline function codes<PCM>(input: v128): v128 {
  const pcm = isBoolean<PCM>();
  let scaled = f32x4.mul(input, f32x4.splat(pcm ? 32768 : 255));
  if (!HAND) scaled = f32x4.min(f32x4.max(scaled, f32x4.splat(pcm ? -32768 : 0)), f32x4.splat(pcm ? 32767 : 255));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(scaled));
}

@inline function packed<PCM>(src: usize): v128 {
  const low = i16x8.narrow_i32x4_s(codes<PCM>(v128.load(src)), codes<PCM>(v128.load(src, 16)));
  if (isBoolean<PCM>()) return low;
  const high = i16x8.narrow_i32x4_s(codes<PCM>(v128.load(src, 32)), codes<PCM>(v128.load(src, 48)));
  return i8x16.narrow_i16x8_u(low, high);
}

@inline function count<PCM>(value: v128): u32 {
  return isBoolean<PCM>() ? popcnt(i16x8.bitmask(i16x8.gt_u(i16x8.abs(value), i16x8.splat(32766)))) :
    popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(-1))));
}

@inline function update<PCM>(prior: v128, value: v128): v128 {
  return isBoolean<PCM>() ? i16x8.max_u(prior, i16x8.abs(value)) :
    i32x4.add(prior, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value)));
}

@inline function summary<PCM>(stat: v128, hits: u32): u64 {
  if (isBoolean<PCM>()) {
    const halves = i16x8.max_u(stat, i16x8.shuffle(stat, stat, 4, 5, 6, 7, 0, 1, 2, 3));
    const pairs = i16x8.max_u(halves, i16x8.shuffle(halves, halves, 2, 3, 0, 1, 6, 7, 4, 5));
    return u64(hits) << 32 | u64(max(i16x8.extract_lane_u(pairs, 0), i16x8.extract_lane_u(pairs, 1)));
  }
  return u64(hits) << 32 | u64(u32(
    i32x4.extract_lane(stat, 0) + i32x4.extract_lane(stat, 1) +
    i32x4.extract_lane(stat, 2) + i32x4.extract_lane(stat, 3)));
}

@inline function disjoint(a: usize, aEnd: u64, b: usize, bEnd: u64): bool {
  return aEnd <= u64(b) || bEnd <= u64(a);
}

@inline function canFuse(dst: usize, hashes: usize, src: usize, groups: u32, shift: i32): bool {
  const limit = u64(memory.size()) << 16;
  const dstEnd = u64(dst) + (u64(groups) << 4), hashEnd = u64(hashes) + (u64(groups) << 4);
  const srcEnd = u64(src) + (u64(groups) << shift);
  return dstEnd <= limit && hashEnd <= limit && srcEnd <= limit &&
    disjoint(dst, dstEnd, hashes, hashEnd) && disjoint(dst, dstEnd, src, srcEnd) && disjoint(hashes, hashEnd, src, srcEnd);
}

@inline function publish<PCM>(dst: usize, hashes: usize, src: usize): v128 {
  const value = packed<PCM>(src);
  v128.store(dst, value);
  store<u64>(hashes, digestWord(u64(i64x2.extract_lane(value, 0))));
  store<u64>(hashes, digestWord(u64(i64x2.extract_lane(value, 1))), 8);
  return value;
}

@inline function handwritten<PCM>(dst: usize, hashes: usize, src: usize, groups: u32, shift: i32): u64 {
  const step = usize(1) << shift;
  let stat = i32x4.splat(0), hits: u32 = 0;
  while (groups >= 4) {
    const a = publish<PCM>(dst, hashes, src), b = publish<PCM>(dst + 16, hashes + 16, src + step);
    const c = publish<PCM>(dst + 32, hashes + 32, src + 2 * step), d = publish<PCM>(dst + 48, hashes + 48, src + 3 * step);
    stat = update<PCM>(update<PCM>(update<PCM>(update<PCM>(stat, a), b), c), d);
    hits += count<PCM>(a) + count<PCM>(b) + count<PCM>(c) + count<PCM>(d);
    dst += 64;
    hashes += 64;
    src += 4 * step;
    groups -= 4;
  }
  while (groups--) {
    const value = publish<PCM>(dst, hashes, src);
    stat = update<PCM>(stat, value);
    hits += count<PCM>(value);
    dst += 16;
    hashes += 16;
    src += step;
  }
  return summary<PCM>(stat, hits);
}

@inline function monitor<PCM>(dst: usize, hashes: usize, src: usize, blocks: u32): u64 {
  const shift = isBoolean<PCM>() ? 5 : 6;
  const groups = blocks >> (shift - 4);
  if (HAND && canFuse(dst, hashes, src, groups, shift)) return handwritten<PCM>(dst, hashes, src, groups, shift);
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(dst + (usize(i) << 4), packed<PCM>(src + (usize(i) << shift)));
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(hashes + (usize(i) << 4), digest(v128.load(dst + (usize(i) << 4))));
  let stat = i32x4.splat(0);
  for (let i: u32 = 0; i < groups; ++i)
    stat = update<PCM>(stat, v128.load(dst + (usize(i) << 4)));
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i)
    hits += count<PCM>(v128.load(dst + (usize(i) << 4)));
  return summary<PCM>(stat, hits);
}

export function pcmMonitor(dst: usize, hashes: usize, src: usize, unused: usize, blocks: u32): u64 {
  return monitor<bool>(dst, hashes, src, blocks);
}

export function lumaMonitor(dst: usize, hashes: usize, src: usize, unused: usize, blocks: u32): u64 {
  return monitor<i32>(dst, hashes, src, blocks);
}
