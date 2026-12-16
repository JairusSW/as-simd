@inline function mix(x: v128): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
  return v128.xor(x, i64x2.shr_u(x, 31));
}

@inline function mixWord(x: u64): u64 {
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9;
  x = (x ^ (x >> 27)) * 0x94d049bb133111eb;
  return x ^ (x >> 31);
}

@inline function packed(seed: v128): v128 {
  const low = mixWord(i64x2.extract_lane(seed, 0)), high = mixWord(i64x2.extract_lane(seed, 1));
  return i64x2.replace_lane(i64x2.splat(low), 1, high);
}

@inline function seededIndexSeed(a: v128, b: v128): v128 {
  return v128.xor(i64x2.add(a, b), i64x2.splat(0x9e3779b97f4a7c15));
}

export function seededIndex(dst: usize, left: usize, right: usize, count: u32): void {
  while (count >= 4) {
    v128.store(dst, packed(seededIndexSeed(v128.load(left), v128.load(right))));
    v128.store(dst, mix(seededIndexSeed(v128.load(left, 16), v128.load(right, 16))), 16);
    v128.store(dst, packed(seededIndexSeed(v128.load(left, 32), v128.load(right, 32))), 32);
    v128.store(dst, mix(seededIndexSeed(v128.load(left, 48), v128.load(right, 48))), 48);
    dst += 64;
    left += 64;
    right += 64;
    count -= 4;
  }
  while (count--) {
    v128.store(dst, mix(seededIndexSeed(v128.load(left), v128.load(right))));
    dst += 16;
    left += 16;
    right += 16;
  }
}

@inline function combineFingerprintsSeed(a: v128, b: v128): v128 {
  return i64x2.add(v128.xor(a, i64x2.splat(0xd6e8feb86659fd93)), v128.or(b, i64x2.splat(1)));
}

export function combineFingerprints(dst: usize, left: usize, right: usize, count: u32): void {
  while (count >= 4) {
    v128.store(dst, packed(combineFingerprintsSeed(v128.load(left), v128.load(right))));
    v128.store(dst, mix(combineFingerprintsSeed(v128.load(left, 16), v128.load(right, 16))), 16);
    v128.store(dst, packed(combineFingerprintsSeed(v128.load(left, 32), v128.load(right, 32))), 32);
    v128.store(dst, mix(combineFingerprintsSeed(v128.load(left, 48), v128.load(right, 48))), 48);
    dst += 64;
    left += 64;
    right += 64;
    count -= 4;
  }
  while (count--) {
    v128.store(dst, mix(combineFingerprintsSeed(v128.load(left), v128.load(right))));
    dst += 16;
    left += 16;
    right += 16;
  }
}

@inline function offsetFingerprintSeed(a: v128, b: v128): v128 {
  return v128.xor(i64x2.sub(a, b), i64x2.splat(0xa0761d6478bd642f));
}

export function offsetFingerprint(dst: usize, left: usize, right: usize, count: u32): void {
  while (count >= 4) {
    v128.store(dst, packed(offsetFingerprintSeed(v128.load(left), v128.load(right))));
    v128.store(dst, mix(offsetFingerprintSeed(v128.load(left, 16), v128.load(right, 16))), 16);
    v128.store(dst, packed(offsetFingerprintSeed(v128.load(left, 32), v128.load(right, 32))), 32);
    v128.store(dst, mix(offsetFingerprintSeed(v128.load(left, 48), v128.load(right, 48))), 48);
    dst += 64;
    left += 64;
    right += 64;
    count -= 4;
  }
  while (count--) {
    v128.store(dst, mix(offsetFingerprintSeed(v128.load(left), v128.load(right))));
    dst += 16;
    left += 16;
    right += 16;
  }
}
