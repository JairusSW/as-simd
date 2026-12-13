const MIX: u64 = 0x9e3779b185ebca87;
const SEED: u64 = 0xc2b2ae3d27d4eb4f;

@inline function pixels(x: v128, gain: f32): v128 {
  const samples = v128.or(v128.and(x, i32x4.splat(0x007fffff)), i32x4.splat(0x3f800000));
  return f32x4.mul(f32x4.sub(samples, f32x4.splat(1.5)), f32x4.splat(gain));
}

@inline function fingerprint(x: v128, first: i32, second: i32): v128 {
  const product = i64x2.mul(x, i64x2.splat(SEED));
  const rotated = v128.or(i64x2.shl(product, first), i64x2.shr_u(product, 64 - first));
  const mixed = i64x2.mul(rotated, i64x2.splat(MIX));
  return v128.or(i64x2.shr_u(mixed, second), i64x2.shl(mixed, 64 - second));
}

@inline function hash(x: u64, first: i32, second: i32): u64 {
  return rotr<u64>(rotl<u64>(x * SEED, u64(first)) * MIX, u64(second));
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function safe(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): bool {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + span <= limit && u64(hashes) + span <= limit &&
    u64(a) + span <= limit && u64(b) + span <= limit &&
    disjoint(dst, hashes, span) && disjoint(dst, a, span) && disjoint(hashes, a, span) &&
    disjoint(dst, b, span) && disjoint(hashes, b, span);
}

@inline function step<Image>(dst: usize, hashes: usize, a: usize, b: usize, offset: usize,
  gain: f32, bias: i16, first: i32, second: i32): void {
  const left = v128.load(a + offset);
  const right = isBoolean<Image>() ? left : v128.load(b + offset);
  const input = isBoolean<Image>() ? left : i64x2.sub(left, right);
  v128.store(dst + offset, isBoolean<Image>() ? pixels(left, gain) :
    i16x8.add_sat_s(i16x8.add_sat_s(left, right), i16x8.splat(bias)));
  store<u64>(hashes + offset, hash(u64(i64x2.extract_lane(input, 0)), first, second));
  store<u64>(hashes + offset, hash(u64(i64x2.extract_lane(input, 1)), first, second), 8);
}

@inline function fused<Image>(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32,
  gain: f32, bias: i16, first: i32, second: i32): void {
  let offset: usize = 0;
  while (blocks >= 4) {
    step<Image>(dst, hashes, a, b, offset, gain, bias, first, second);
    step<Image>(dst, hashes, a, b, offset + 16, gain, bias, first, second);
    step<Image>(dst, hashes, a, b, offset + 32, gain, bias, first, second);
    step<Image>(dst, hashes, a, b, offset + 48, gain, bias, first, second);
    offset += 64;
    blocks -= 4;
  }
  while (blocks--) {
    step<Image>(dst, hashes, a, b, offset, gain, bias, first, second);
    offset += 16;
  }
}

export function previewFingerprint(dst: usize, hashes: usize, src: usize, settings: i32, blocks: u32): void {
  const gain = f32(i32(8) + (settings & 7)) * 0.0625;
  const first = settings ^ 31, second = settings ^ 37;
  if (HAND != 0 && blocks >= 4 && safe(dst, hashes, src, src, blocks)) {
    fused<bool>(dst, hashes, src, src, blocks, gain, 0, first, second);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, pixels(v128.load(src + offset), gain));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, fingerprint(v128.load(src + offset), first, second));
  }
}

export function mixFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  const bias = i16(blocks & 31) - 16;
  const first = i32(blocks) ^ 31, second = i32(blocks) ^ 37;
  if (HAND != 0 && blocks >= 4 && safe(dst, hashes, a, b, blocks)) {
    fused<i32>(dst, hashes, a, b, blocks, 0, bias, first, second);
    return;
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const sum = i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset));
    v128.store(dst + offset, i16x8.add_sat_s(sum, i16x8.splat(bias)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, fingerprint(i64x2.sub(v128.load(a + offset), v128.load(b + offset)), first, second));
  }
}
