@inline function finalize(x: v128): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
  return v128.xor(x, i64x2.shr_u(x, 31));
}

@inline function finalizeWord(x: u64): u64 {
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9;
  x = (x ^ (x >> 27)) * 0x94d049bb133111eb;
  return x ^ (x >> 31);
}

@inline function writeMixedWord(dst: usize, words: usize, salts: usize): void {
  const left = v128.load(words);
  const right = v128.load(salts);
  const low = finalizeWord(i64x2.extract_lane(left, 0) ^ i64x2.extract_lane(right, 0));
  const high = finalizeWord(i64x2.extract_lane(left, 1) ^ i64x2.extract_lane(right, 1));
  v128.store(dst, i64x2.replace_lane(i64x2.splat(low), 1, high));
}

export function saltedFinalize(dst: usize, words: usize, salts: usize, count: u32): void {
  if (isDefined(HAND_MIXED) && HAND_MIXED) {
    while (count >= 4) {
      writeMixedWord(dst, words, salts);
      v128.store(dst + 16, finalize(v128.xor(v128.load(words, 16), v128.load(salts, 16))));
      writeMixedWord(dst + 32, words + 32, salts + 32);
      v128.store(dst + 48, finalize(v128.xor(v128.load(words, 48), v128.load(salts, 48))));
      words += 64;
      salts += 64;
      dst += 64;
      count -= 4;
    }
  }
  while (count--) {
    v128.store(dst, finalize(v128.xor(v128.load(words), v128.load(salts))));
    words += 16;
    salts += 16;
    dst += 16;
  }
}
