@inline
function rgba(r: i8, g: i8, b: i8, a: i8): v128 {
  return i8x16(r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a);
}

// Identify calibrated channels that reached the requested output code.
export function calibratedColor(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    if (isDefined(HAND_CHANNEL_LABEL)) {
      const relative = i8x16.add(input, rgba(0, 38, -108, 1));
      v128.store(dst, i8x16.le_u(relative, rgba(24, 37, 0, 0)));
    } else {
      v128.store(dst, i8x16.eq(
        i8x16.min_u(
          i8x16.max_u(
            i8x16.add_sat_u(input, i8x16(16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0)),
            i8x16(40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0)),
          i8x16(-16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1)),
        i8x16(40, -26, -128, -1, 40, -26, -128, -1, 40, -26, -128, -1, 40, -26, -128, -1)));
    }
    src += 16;
    dst += 16;
  }
}

// Mark PCM channels whose calibrated samples differ from their target codes.
export function pcmLabels(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    if (isDefined(HAND_CHANNEL_LABEL)) {
      const offset = i16x8(-32768, -25000, 600, 0, -32768, -25000, 600, 0);
      const relative = i16x8.add(input, offset);
      const width = i16x8(18768, 7767, 0, 0, 18768, 7767, 0, 0);
      const different = i16x8.gt_u(relative, width);
      v128.store(dst, v128.or(different, i16x8(0, 0, 0, -1, 0, 0, 0, -1)));
    } else {
      v128.store(dst, i16x8.ne(
        i16x8.min_s(
          i16x8.max_s(
            i16x8.add_sat_s(input, i16x8(2000, -3000, 700, 0, 2000, -3000, 700, 0)),
            i16x8(-12000, -16000, -18000, -8000, -12000, -16000, -18000, -8000)),
          i16x8(24000, 22000, 20000, 16000, 24000, 22000, 20000, 16000)),
        i16x8(-12000, 22000, 100, 16001, -12000, 22000, 100, 16001)));
    }
    src += 16;
    dst += 16;
  }
}
