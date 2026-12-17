// RAID-6 P = A ^ B and Q = A ^ 92B in GF(256) modulo 0x11d.
@inline function twice(x: v128): v128 {
  const carry = v128.and(i64x2.shr_u(x, 7), i8x16.splat(1));
  const reduction = v128.or(v128.or(carry, i64x2.shl(carry, 2)),
    v128.or(i64x2.shl(carry, 3), i64x2.shl(carry, 4)));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-2)), reduction);
}

@inline function times14(x: v128): v128 {
  const x2 = twice(x);
  const x4 = twice(x2);
  return v128.xor(v128.xor(x2, x4), twice(x4));
}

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
