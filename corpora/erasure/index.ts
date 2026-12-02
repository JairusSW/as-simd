// P = A + B, Q = A + 2B after removing the surviving shards.
// In GF(16) modulo x^4 + x + 1, (1 + 2)^-1 = 14.
@inline function twice(x: v128): v128 {
  const carry = v128.and(i64x2.shr_u(x, 3), i8x16.splat(0x11));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-18)), v128.or(carry, i64x2.shl(carry, 1)));
}

@inline function times14(x: v128): v128 {
  const x2 = twice(x);
  const x4 = twice(x2);
  return v128.xor(v128.xor(x2, x4), twice(x4));
}

// One block holds 32 independent nibble symbols. Output both missing shards.
export function recoverTwo(dst: usize, p: usize, q: usize, blocks: u32): void {
  const bytes = <usize>blocks << 4;
  const first = dst;
  let second = dst + bytes;
  let src = p;
  let n = blocks;
  while (n--) {
    v128.store(second, times14(v128.xor(v128.load(src), v128.load(q))));
    src += 16; q += 16; second += 16;
  }
  second = first + bytes;
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(p), v128.load(second)));
    p += 16; second += 16; dst += 16;
  }
}
