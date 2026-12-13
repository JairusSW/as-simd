// Quantize signed PCM before lower-precision processing.
export function pcmQuantize(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i16x8.shr_s(x, 3));
    else {
      const low = i32x4.shr_s(i32x4.extend_low_i16x8_s(x), 3);
      const high = i32x4.shr_s(i32x4.extend_high_i16x8_s(x), 3);
      v128.store(dst, i16x8.narrow_i32x4_s(low, high));
    }
    src += 16;
    dst += 16;
  }
}

// Convert 16-bit color samples to the 10-bit range used by a signed filter.
export function color10Bit(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i16x8.shr_u(x, 6));
    else {
      const low = i32x4.shr_u(i32x4.extend_low_i16x8_u(x), 6);
      const high = i32x4.shr_u(i32x4.extend_high_i16x8_u(x), 6);
      v128.store(dst, i16x8.narrow_i32x4_s(low, high));
    }
    src += 16;
    dst += 16;
  }
}

// Expand signed byte classifications into full-lane masks.
export function signedByteMask(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (HAND) v128.store(dst, i8x16.shr_s(x, 7));
    else {
      const low = i16x8.shr_s(i16x8.extend_low_i8x16_s(x), 14);
      const high = i16x8.shr_s(i16x8.extend_high_i8x16_s(x), 14);
      v128.store(dst, i8x16.narrow_i16x8_s(low, high));
    }
    src += 16;
    dst += 16;
  }
}
