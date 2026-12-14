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

@inline function pcmCodes(values: v128): v128 {
  let scaled = f32x4.mul(values, f32x4.splat(32768));
  if (!HAND) scaled = f32x4.min(f32x4.max(scaled, f32x4.splat(-32768)), f32x4.splat(32767));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(scaled));
}

@inline function pixelCodes(values: v128): v128 {
  let scaled = f32x4.mul(values, f32x4.splat(255));
  if (!HAND) scaled = f32x4.min(f32x4.max(scaled, f32x4.splat(0)), f32x4.splat(255));
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(scaled));
}

@inline function packPCM(src: usize): v128 {
  return i16x8.narrow_i32x4_s(pcmCodes(v128.load(src)), pcmCodes(v128.load(src, 16)));
}

@inline function packPixels(src: usize): v128 {
  const a = pixelCodes(v128.load(src)), b = pixelCodes(v128.load(src, 16));
  const c = pixelCodes(v128.load(src, 32)), d = pixelCodes(v128.load(src, 48));
  return i8x16.narrow_i16x8_u(i16x8.narrow_i32x4_s(a, b), i16x8.narrow_i32x4_s(c, d));
}

@inline function publish<PCM>(dst: usize, hashes: usize, src: usize, tile: usize): void {
  const offset = tile << 4;
  const value = isBoolean<PCM>() ? packPCM(src + (tile << 5)) : packPixels(src + (tile << 6));
  v128.store(dst + offset, value);
  store<u64>(hashes + offset, digestWord(u64(i64x2.extract_lane(value, 0))));
  store<u64>(hashes + offset, digestWord(u64(i64x2.extract_lane(value, 1))), 8);
}

@inline function disjoint(a: usize, aEnd: u64, b: usize, bEnd: u64): bool {
  return aEnd <= u64(b) || bEnd <= u64(a);
}

@inline function canFuse(dst: usize, hashes: usize, src: usize, groups: u32, shift: i32): bool {
  const limit = u64(memory.size()) << 16;
  const dstEnd = u64(dst) + (u64(groups) << 4);
  const hashEnd = u64(hashes) + (u64(groups) << 4);
  const srcEnd = u64(src) + (u64(groups) << shift);
  return dstEnd <= limit && hashEnd <= limit && srcEnd <= limit &&
    disjoint(dst, dstEnd, hashes, hashEnd) && disjoint(dst, dstEnd, src, srcEnd) && disjoint(hashes, hashEnd, src, srcEnd);
}

@inline function combined<PCM>(dst: usize, hashes: usize, src: usize, groups: u32): void {
  let i: u32 = 0;
  for (; groups - i >= 4; i += 4) {
    publish<PCM>(dst, hashes, src, i);
    publish<PCM>(dst, hashes, src, i + 1);
    publish<PCM>(dst, hashes, src, i + 2);
    publish<PCM>(dst, hashes, src, i + 3);
  }
  for (; i < groups; ++i) publish<PCM>(dst, hashes, src, i);
}

export function pcmFingerprint(dst: usize, hashes: usize, src: usize, unused: usize, blocks: u32): void {
  const groups = blocks >> 1;
  if (HAND && canFuse(dst, hashes, src, groups, 5)) {
    combined<bool>(dst, hashes, src, groups);
    return;
  }
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(dst + (usize(i) << 4), packPCM(src + (usize(i) << 5)));
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(hashes + (usize(i) << 4), digest(v128.load(dst + (usize(i) << 4))));
}

export function pixelFingerprint(dst: usize, hashes: usize, src: usize, unused: usize, blocks: u32): void {
  const groups = blocks >> 2;
  if (HAND && canFuse(dst, hashes, src, groups, 6)) {
    combined<i32>(dst, hashes, src, groups);
    return;
  }
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(dst + (usize(i) << 4), packPixels(src + (usize(i) << 6)));
  for (let i: u32 = 0; i < groups; ++i)
    v128.store(hashes + (usize(i) << 4), digest(v128.load(dst + (usize(i) << 4))));
}
