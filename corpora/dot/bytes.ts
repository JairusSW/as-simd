// The baseline uses standard SIMD. The handwritten profile uses byte dots.
@inline function signedPairs(x: v128, weights: v128): v128 {
  if (isDefined(AS_SIMD_HAND_BYTE_DOT)) return i16x8.relaxed_dot_i8x16_i7x16_s(x, weights);
  return i16x8.narrow_i32x4_s(
    i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_s(x), i16x8.extend_low_i8x16_u(weights)),
    i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_s(x), i16x8.extend_high_i8x16_u(weights)),
  );
}

@inline function filteredPairs(x: v128): v128 {
  if (isDefined(AS_SIMD_HAND_BYTE_DOT)) {
    const signed = v128.xor(x, i8x16.splat(-128));
    const weights = i8x16(0, 127, 4, 6, 16, 31, 24, 35, 1, 127, 44, 19, 10, 21, 58, 23);
    const bias = i16x8(16256, 1280, 6016, 7552, 16384, 8064, 3968, 10368);
    return i16x8.add(i16x8.relaxed_dot_i8x16_i7x16_s(signed, weights), bias);
  }
  const low = i16x8(0, 127, 4, 6, 16, 31, 24, 35);
  const high = i16x8(1, 127, 44, 19, 10, 21, 58, 23);
  return i16x8.narrow_i32x4_s(
    i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(x), low),
    i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(x), high),
  );
}

export function quantizedPairs(dst: usize, src: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const w = v128.and(v128.load(weights), i8x16.splat(127));
    v128.store(dst, signedPairs(x, w));
    dst += 16; src += 16; weights += 16;
  }
}

export function pixelFilter(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, filteredPairs(v128.load(src)));
    dst += 16; src += 16;
  }
}

export function quantizedQuads(dst: usize, src: usize, weights: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const w = v128.and(v128.load(weights), i8x16.splat(127));
    if (isDefined(AS_SIMD_HAND_BYTE_DOT)) {
      v128.store(dst, i32x4.relaxed_dot_i8x16_i7x16_add_s(x, w, i32x4.splat(0)));
    } else {
      v128.store(dst, i32x4.extadd_pairwise_i16x8_s(signedPairs(x, w)));
    }
    dst += 16; src += 16; weights += 16;
  }
}

// The unsigned pair can overflow i16, so its saturating narrow must survive.
export function colorClipped(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const w = i16x8.splat(127);
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.narrow_i32x4_s(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(x), w),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(x), w),
    ));
    dst += 16; src += 16;
  }
}
