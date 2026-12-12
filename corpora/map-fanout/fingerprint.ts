const PRIME: u64 = 0x9e3779b185ebca87;
const SEED: u64 = 0x27d4eb2f165667c5;
const MIX1: u64 = 0xff51afd7ed558ccd;
const MIX2: u64 = 0xc4ceb9fe1a85ec53;
const ROUND: u64 = 0xc2b2ae3d27d4eb4f;
const MERGE: u64 = 0x85ebca77c2b2ae63;

@inline function rotateVector(x: v128): v128 {
  const product = i64x2.mul(x, i64x2.splat(i64(ROUND)));
  const first = i64x2.mul(v128.or(i64x2.shl(product, 31), i64x2.shr_u(product, 33)),
    i64x2.splat(i64(PRIME)));
  const second = v128.or(i64x2.shr_u(first, 37), i64x2.shl(first, 27));
  return i64x2.add(i64x2.mul(second, i64x2.splat(i64(PRIME))), i64x2.splat(i64(MERGE)));
}

@inline function mixVector(x: v128): v128 {
  let h = v128.xor(x, i64x2.shr_u(x, 33));
  h = i64x2.mul(h, i64x2.splat(i64(MIX1)));
  h = v128.xor(h, i64x2.shr_u(h, 33));
  h = i64x2.mul(h, i64x2.splat(i64(MIX2)));
  return v128.xor(h, i64x2.shr_u(h, 33));
}

@inline function imageHash(x: v128): v128 {
  if (SHIFTED == 3) return rotateVector(x);
  if (SHIFTED == 2) return mixVector(x);
  const hash = i64x2.add(i64x2.mul(v128.xor(x, i64x2.splat(SEED)), i64x2.splat(i64(PRIME))), i64x2.splat(SEED));
  return SHIFTED ? i64x2.shr_u(hash, 17) : hash;
}

@inline function audioHash(x: v128, y: v128): v128 {
  if (SHIFTED == 3) return rotateVector(i64x2.sub(x, y));
  if (SHIFTED == 2) return mixVector(i64x2.sub(x, y));
  const hash = i64x2.mul(i64x2.sub(x, y), i64x2.splat(i64(PRIME)));
  return SHIFTED ? i64x2.shr_s(hash, -57) : hash;
}

@inline function wordHash(x: u64, y: u64, audio: bool): u64 {
  if (SHIFTED == 3) {
    const first = rotl<u64>((audio ? x - y : x) * ROUND, 31) * PRIME;
    return rotl<u64>(first, 27) * PRIME + MERGE;
  }
  if (SHIFTED == 2) {
    let h = audio ? x - y : x;
    h = (h ^ (h >> 33)) * MIX1;
    h = (h ^ (h >> 33)) * MIX2;
    return h ^ (h >> 33);
  }
  if (audio) {
    const hash = (x - y) * PRIME;
    return SHIFTED ? u64(i64(hash) >> 7) : hash;
  }
  const hash = (x ^ SEED) * PRIME + SEED;
  return SHIFTED ? hash >> 17 : hash;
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

@inline function gatherStep(dst: usize, hashes: usize, a: usize, b: usize, off: usize, audio: bool): void {
  const lo = load<u64>(a + off), hi = load<u64>(a + off, 8);
  const otherLo = audio ? load<u64>(b + off) : 0, otherHi = audio ? load<u64>(b + off, 8) : 0;
  const x = i64x2.replace_lane(i64x2.splat(lo), 1, hi);
  const y = i64x2.replace_lane(i64x2.splat(otherLo), 1, otherHi);
  v128.store(dst + off, audio ? i16x8.add_sat_s(x, y) : i8x16.add_sat_u(x, i8x16.splat(24)));
  store<u64>(hashes + off, wordHash(lo, otherLo, audio));
  store<u64>(hashes + off, wordHash(hi, otherHi, audio), 8);
}

@inline function step(dst: usize, hashes: usize, a: usize, b: usize, off: usize, audio: bool): void {
  if (HAND == 3) {
    gatherStep(dst, hashes, a, b, off, audio);
    return;
  }
  const x = v128.load(a + off);
  const y = audio ? v128.load(b + off) : x;
  v128.store(dst + off, audio ? i16x8.add_sat_s(x, y) : i8x16.add_sat_u(x, i8x16.splat(24)));
  if (HAND == 1) {
    v128.store(hashes + off, audio ? audioHash(x, y) : imageHash(x));
  } else {
    const lo = load<u64>(a + off);
    const hi = load<u64>(a + off, 8);
    store<u64>(hashes + off, wordHash(lo, audio ? load<u64>(b + off) : 0, audio));
    store<u64>(hashes + off, wordHash(hi, audio ? load<u64>(b + off, 8) : 0, audio), 8);
  }
}

@inline function fused(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32, audio: bool): void {
  let i: u32 = 0;
  for (; blocks - i >= 4; i += 4) {
    const off = usize(i) << 4;
    step(dst, hashes, a, b, off, audio);
    step(dst, hashes, a, b, off + 16, audio);
    step(dst, hashes, a, b, off + 32, audio);
    step(dst, hashes, a, b, off + 48, audio);
  }
  for (; i < blocks; i++) step(dst, hashes, a, b, usize(i) << 4, audio);
}

export function previewFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4 && safe(dst, hashes, a, a, blocks)) {
    fused(dst, hashes, a, a, blocks, false);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const off = usize(i) << 4;
    v128.store(dst + off, i8x16.add_sat_u(v128.load(a + off), i8x16.splat(24)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const off = usize(i) << 4;
    v128.store(hashes + off, imageHash(v128.load(a + off)));
  }
}

export function mixFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND != 0 && blocks >= 4 && safe(dst, hashes, a, b, blocks)) {
    fused(dst, hashes, a, b, blocks, true);
    return;
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const off = usize(i) << 4;
    v128.store(dst + off, i16x8.add_sat_s(v128.load(a + off), v128.load(b + off)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const off = usize(i) << 4;
    v128.store(hashes + off, audioHash(v128.load(a + off), v128.load(b + off)));
  }
}
