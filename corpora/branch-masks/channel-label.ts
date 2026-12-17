@inline
function rgba(r: i8, g: i8, b: i8, a: i8): v128 {
  return i8x16(r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a);
}

// Identify calibrated channels that reached the requested output code.
export function calibratedColor(dst: usize, src: usize, blocks: u32): void {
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
