export function pcmProducts(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const products = HAND
      ? i32x4.extmul_low_i16x8_s(x, y)
      : i32x4.mul(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    v128.store(dst, products);
    dst += 16; a += 16; b += 16;
  }
}

export function phaseProducts(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const products = HAND
      ? i64x2.extmul_high_i32x4_u(x, y)
      : i64x2.mul(i64x2.extend_high_i32x4_u(x), i64x2.extend_high_i32x4_u(y));
    v128.store(dst, products);
    dst += 16; a += 16; b += 16;
  }
}

export function lumaPairSums(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    let sums: v128;
    if (HAND) {
      sums = i16x8.extadd_pairwise_i8x16_u(x);
    } else {
      const even = i8x16.shuffle(x, x, 0, 2, 4, 6, 8, 10, 12, 14, 0, 0, 0, 0, 0, 0, 0, 0);
      const odd = i8x16.shuffle(x, x, 1, 3, 5, 7, 9, 11, 13, 15, 0, 0, 0, 0, 0, 0, 0, 0);
      sums = i16x8.add(i16x8.extend_low_i8x16_u(even), i16x8.extend_low_i8x16_u(odd));
    }
    v128.store(dst, sums);
    dst += 16; a += 16;
  }
}

export function stereoPairSums(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    let sums: v128;
    if (HAND) {
      sums = i32x4.extadd_pairwise_i16x8_s(x);
    } else {
      const left = i8x16.shuffle(x, x, 0, 1, 4, 5, 8, 9, 12, 13, 0, 0, 0, 0, 0, 0, 0, 0);
      const right = i8x16.shuffle(x, x, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 6, 7, 10, 11, 14, 15);
      sums = i32x4.add(i32x4.extend_low_i16x8_s(left), i32x4.extend_high_i16x8_s(right));
    }
    v128.store(dst, sums);
    dst += 16; a += 16;
  }
}
