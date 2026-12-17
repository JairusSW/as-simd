const RED_BLUE: u64 = 0xf81ff81ff81ff81f;

@inline function finish(x: v128): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
  return v128.xor(x, i64x2.shr_u(x, 31));
}

@inline function finishWord(x: u64): u64 {
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9;
  x = (x ^ (x >> 27)) * 0x94d049bb133111eb;
  return x ^ (x >> 31);
}

export function maskedFingerprint(dst: usize, colors: usize, background: usize, count: u32): void {
  if (isDefined(HAND_MIXED) && HAND_MIXED) {
    while (count >= 2) {
      const seed = v128.bitselect(v128.load(colors), v128.load(background), i64x2.splat(RED_BLUE));
      const low = finishWord(i64x2.extract_lane(seed, 0));
      const high = finishWord(i64x2.extract_lane(seed, 1));
      v128.store(dst, i64x2.replace_lane(i64x2.splat(low), 1, high));
      v128.store(dst + 16, finish(v128.bitselect(v128.load(colors, 16), v128.load(background, 16), i64x2.splat(RED_BLUE))));
      colors += 32;
      background += 32;
      dst += 32;
      count -= 2;
    }
  }
  while (count--) {
    v128.store(dst, finish(v128.bitselect(v128.load(colors), v128.load(background), i64x2.splat(RED_BLUE))));
    colors += 16;
    background += 16;
    dst += 16;
  }
}
