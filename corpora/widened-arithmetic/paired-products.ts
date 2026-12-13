@inline function even(x: v128): v128 {
  return i8x16.shuffle(x, x, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13);
}

@inline function odd(x: v128): v128 {
  return i8x16.shuffle(x, x, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15);
}

// Two channel products per frame, with a wrapping signed 32-bit result.
export function stereoProducts(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const products = HAND ? i32x4.dot_i16x8_s(x, y) : i32x4.add(
      i32x4.mul(i32x4.extend_low_i16x8_s(even(x)), i32x4.extend_low_i16x8_s(even(y))),
      i32x4.mul(i32x4.extend_high_i16x8_s(odd(x)), i32x4.extend_high_i16x8_s(odd(y))),
    );
    v128.store(dst, products);
    dst += 16; a += 16; b += 16;
  }
}

// RGB-to-luma's red/green weighted stage. The two coefficients repeat
// across four interleaved pixels. Keep the coefficient order mixed.
export function lumaWeightedPairs(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    const weights = i16x8(77, 150, 77, 150, 77, 150, 77, 150);
    const products = HAND ? i32x4.dot_i16x8_s(x, weights) : i32x4.add(
      i32x4.extmul_low_i16x8_s(even(x), even(weights)),
      i32x4.extmul_low_i16x8_s(odd(weights), odd(x)),
    );
    v128.store(dst, products);
    dst += 16; a += 16;
  }
}

// The interleaved real and imaginary components contribute to squared
// magnitude. Arithmetic remains wrapping, including the all-MIN pair.
export function complexPower(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    const power = HAND ? i32x4.dot_i16x8_s(x, x) : i32x4.add(
      i32x4.mul(i32x4.extend_high_i16x8_s(odd(x)), i32x4.extend_high_i16x8_s(odd(x))),
      i32x4.mul(i32x4.extend_low_i16x8_s(even(x)), i32x4.extend_low_i16x8_s(even(x))),
    );
    v128.store(dst, power);
    dst += 16; a += 16;
  }
}
