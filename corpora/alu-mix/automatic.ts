@inline function finalize(x: v128): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
  return v128.xor(x, i64x2.shr_u(x, 31));
}
@inline function xorshift(x: v128): v128 {
  x = v128.xor(x, i64x2.shl(x, 13));
  x = v128.xor(x, i64x2.shr_u(x, 7));
  return v128.xor(x, i64x2.shl(x, 17));
}

export function finalize64(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, finalize(v128.load(src)));
    src += 16; dst += 16;
  }
}

export function xorshift64(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, xorshift(v128.load(src)));
    src += 16; dst += 16;
  }
}

export function fourFinalizers(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, finalize(finalize(finalize(finalize(v128.load(src))))));
    src += 16; dst += 16;
  }
}

export function fourXorshifts(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, xorshift(xorshift(xorshift(xorshift(v128.load(src))))));
    src += 16; dst += 16;
  }
}
