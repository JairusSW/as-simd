@inline function mix(x: v128): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
  return v128.xor(x, i64x2.shr_u(x, 31));
}

@inline function seededIndexSeed(a: v128, b: v128): v128 {
  return v128.xor(i64x2.add(a, b), i64x2.splat(0x9e3779b97f4a7c15));
}

export function seededIndex(dst: usize, left: usize, right: usize, count: u32): void {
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
  while (count--) {
    v128.store(dst, mix(offsetFingerprintSeed(v128.load(left), v128.load(right))));
    dst += 16;
    left += 16;
    right += 16;
  }
}
