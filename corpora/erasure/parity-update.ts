// Update RAID-6 P and Q when a data shard changes, using Q coefficient 14
// in GF(256) modulo 0x11d.
@inline function twice(x: v128): v128 {
  const carry = v128.and(i64x2.shr_u(x, 7), i8x16.splat(1));
  const reduction = v128.or(v128.or(carry, i64x2.shl(carry, 2)),
    v128.or(i64x2.shl(carry, 3), i64x2.shl(carry, 4)));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-2)), reduction);
}

@inline function times14(x: v128): v128 {
  const doubled = twice(x);
  const quadrupled = twice(doubled);
  return v128.xor(v128.xor(doubled, quadrupled), twice(quadrupled));
}

export function updateParity(p: usize, q: usize, before: usize, after: usize, blocks: u32): void {
  while (blocks--) {
    const delta = v128.xor(v128.load(before), v128.load(after));
    v128.store(p, v128.xor(v128.load(p), delta));
    v128.store(q, v128.xor(v128.load(q), times14(delta)));
    p += 16;
    q += 16;
    before += 16;
    after += 16;
  }
}
