const multiplierA: u64 = 0xbf58476d1ce4e5b9;
const multiplierB: u64 = 0x94d049bb133111eb;

@inline function hashWord(x: u64, shift: i32): u64 {
  x = (x ^ (x >> shift)) * multiplierA;
  x = (x ^ (x >> 27)) * multiplierB;
  return x ^ (x >> shift);
}

@inline function scaleWord(x: i64, shift: i32): u64 {
  const coarse = u64(x >> shift) * multiplierA;
  return (coarse ^ (coarse << shift)) * multiplierB;
}

export function configurableHash(dst: usize, src: usize, shift: i32, blocks: u32): void {
  while (blocks--) {
    if (HAND) {
      const low = hashWord(load<u64>(src), shift);
      const high = hashWord(load<u64>(src, 8), shift);
      store<u64>(dst, high, 8);
      store<u64>(dst, low);
    } else {
      let x = v128.load(src);
      x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, shift)), i64x2.splat(multiplierA));
      x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(multiplierB));
      v128.store(dst, v128.xor(x, i64x2.shr_u(x, shift)));
    }
    src += 16;
    dst += 16;
  }
}

export function shiftedFingerprint(dst: usize, src: usize, shift: i32, blocks: u32): void {
  while (blocks--) {
    if (HAND) {
      const low = scaleWord(load<i64>(src), shift);
      const high = scaleWord(load<i64>(src, 8), shift);
      store<u64>(dst, high, 8);
      store<u64>(dst, low);
    } else {
      const input = v128.load(src);
      const coarse = i64x2.mul(i64x2.shr_s(input, shift), i64x2.splat(multiplierA));
      const mixed = v128.xor(coarse, i64x2.shl(coarse, shift));
      v128.store(dst, i64x2.mul(mixed, i64x2.splat(multiplierB)));
    }
    src += 16;
    dst += 16;
  }
}
