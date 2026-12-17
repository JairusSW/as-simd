@inline
function rgba(r: i8, g: i8, b: i8, a: i8): v128 {
  return i8x16(r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a);
}

// Identify calibrated channels that reached the requested output code.
export function calibratedColor(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    let mask: v128;
    if (isDefined(HAND_CHANNEL_LABEL)) {
      const relative = i8x16.add(input, rgba(0, 38, -108, 1));
      mask = i8x16.le_u(relative, rgba(24, 37, 0, 0));
    } else {
      const exposed = i8x16.add_sat_u(input, rgba(16, 12, 20, 0));
      const lifted = i8x16.max_u(exposed, rgba(40, 32, 48, 0));
      const calibrated = i8x16.min_u(lifted, rgba(-16, -26, -36, -1));
      mask = i8x16.eq(calibrated, rgba(40, -26, -128, -1));
    }
    v128.store(dst, mask);
    src += 16;
    dst += 16;
  }
}
