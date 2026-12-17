// Each output lane accumulates four products from the byte streams.
@inline function combine(lo: v128, hi: v128, accumulator: v128): v128 {
  const even = i32x4.shuffle(lo, hi, 0, 2, 4, 6);
  const odd = i32x4.shuffle(lo, hi, 1, 3, 5, 7);
  return i32x4.add(i32x4.add(even, odd), accumulator);
}


@inline function dot<TA, TB>(a: v128, b: v128, c: v128): v128 {
  if (isSigned<TA>() && isSigned<TB>()) {
    return combine(
      i32x4.extadd_pairwise_i16x8_s(i16x8.extmul_low_i8x16_s(a, b)),
      i32x4.extadd_pairwise_i16x8_s(i16x8.extmul_high_i8x16_s(a, b)),
      c,
    );
  }
  if (!isSigned<TA>() && !isSigned<TB>()) {
    return combine(
      i32x4.extadd_pairwise_i16x8_u(i16x8.extmul_low_i8x16_u(a, b)),
      i32x4.extadd_pairwise_i16x8_u(i16x8.extmul_high_i8x16_u(a, b)),
      c,
    );
  }
  return combine(
    i32x4.extadd_pairwise_i16x8_s(
      i16x8.mul(i16x8.extend_low_i8x16_s(a), i16x8.extend_low_i8x16_u(b)),
    ),
    i32x4.extadd_pairwise_i16x8_s(
      i16x8.mul(i16x8.extend_high_i8x16_s(a), i16x8.extend_high_i8x16_u(b)),
    ),
    c,
  );
}


@inline function stream<TA, TB>(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  blocks: usize,
): void {
  for (let pos: usize = 0; pos < blocks * 16; pos += 16) {
    v128.store(
      dst + pos,
      dot<TA, TB>(v128.load(a + pos), v128.load(b + pos), v128.load(c + pos)),
    );
  }
}

export function scanSigned(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  blocks: usize,
): void {
  stream<i8, i8>(dst, a, b, c, blocks);
}

export function scanUnsigned(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  blocks: usize,
): void {
  stream<u8, u8>(dst, a, b, c, blocks);
}

export function scanMixed(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  blocks: usize,
): void {
  stream<i8, u8>(dst, a, b, c, blocks);
}

// Another conventional spelling computes the halfword dots directly.
export function scanHalfDots(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  blocks: usize,
): void {
  for (let pos: usize = 0; pos < blocks * 16; pos += 16) {
    const x = v128.load(a + pos);
    const y = v128.load(b + pos);
    const lo = i32x4.dot_i16x8_s(
      i16x8.extend_low_i8x16_s(x),
      i16x8.extend_low_i8x16_s(y),
    );
    const hi = i32x4.dot_i16x8_s(
      i16x8.extend_high_i8x16_s(x),
      i16x8.extend_high_i8x16_s(y),
    );
    v128.store(dst + pos, combine(lo, hi, v128.load(c + pos)));
  }
}
