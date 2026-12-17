// Four independent data-parallel maps using wrapping 64-bit arithmetic.
export function polynomialStep(dst: usize, state: usize, symbols: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(state);
    const scaled = HAND ? i64x2.sub(i64x2.shl(x, 5), x) : i64x2.mul(x, i64x2.splat(31));
    v128.store(dst, i64x2.add(scaled, v128.load(symbols)));
    dst += 16;
    state += 16;
    symbols += 16;
  }
}

export function rowOffset(dst: usize, rows: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(rows);
    // Walk backwards through rows with a 4096-byte payload and one tag byte.
    const offset = HAND ? i64x2.sub(i64x2.neg(x), i64x2.shl(x, 12)) : i64x2.mul(x, i64x2.splat(-4097));
    v128.store(dst, offset);
    dst += 16;
    rows += 16;
  }
}

@inline function product32(x: v128, lo: i32, hi: i32): v128 {
  const lowWords = i32x4.shuffle(x, x, 0, 2, 0, 2);
  const low = i64x2.extmul_low_i32x4_u(lowWords, i32x4(lo, hi, 0, 0));
  return i64x2.add(low, i32x4.mul(x, i32x4(0, lo, 0, hi)));
}

export function counterHash(dst: usize, keys: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(keys);
    const product = HAND
      ? product32(x, <i32>0x9e3779b1, <i32>0x85ebca77)
      : i64x2.mul(x, i64x2(0x9e3779b1, 0x85ebca77));
    v128.store(dst, product);
    dst += 16;
    keys += 16;
  }
}

export function generatorStep(dst: usize, state: usize, increments: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(state);
    const next = HAND ? product32(x, 1664525, 22695477) : i64x2.mul(x, i64x2(1664525, 22695477));
    v128.store(dst, i64x2.add(next, v128.load(increments)));
    dst += 16;
    state += 16;
    increments += 16;
  }
}
