// Identify calibrated channels that reached the requested output code.
export function calibratedColor(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const exposed = i8x16.add_sat_u(input, i8x16(16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0, 16, 12, 20, 0));
    const lifted = i8x16.max_u(exposed, i8x16(40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0, 40, 32, 48, 0));
    const calibrated = i8x16.min_u(lifted, i8x16(-16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1, -16, -26, -36, -1));
    v128.store(dst, i8x16.eq(calibrated, i8x16(40, -26, -128, -1, 40, -26, -128, -1, 40, -26, -128, -1, 40, -26, -128, -1)));
    src += 16;
    dst += 16;
  }
}

// Mark PCM channels whose calibrated samples differ from their target codes.
export function pcmLabels(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const input = v128.load(src);
    const exposed = i16x8.add_sat_s(input, i16x8(2000, -3000, 700, 0, 2000, -3000, 700, 0));
    const lifted = i16x8.max_s(exposed, i16x8(-12000, -16000, -18000, -8000, -12000, -16000, -18000, -8000));
    const calibrated = i16x8.min_s(lifted, i16x8(24000, 22000, 20000, 16000, 24000, 22000, 20000, 16000));
    v128.store(dst, i16x8.ne(calibrated, i16x8(-12000, 22000, 100, 16001, 1500, -3500, -18000, 9000)));
    src += 16;
    dst += 16;
  }
}
