export function stereoGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(v128.load(src),
      i16x8(21357, 28672, 21357, 28672, 21357, 28672, 21357, 28672)));
    dst += 16; src += 16;
  }
}

export function stereoPan(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(
      i16x8(0, 24576, 0, 24576, 0, 24576, 0, 24576), v128.load(src)));
    dst += 16; src += 16;
  }
}

export function stereoPhase(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(v128.load(src),
      i16x8(-32768, -12345, -32768, -12345, -32768, -12345, -32768, -12345)));
    dst += 16; src += 16;
  }
}

export function stereoMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_s(v128.load(dst), i16x8.q15mulr_sat_s(v128.load(src),
      i16x8(24576, -16384, 24576, -16384, 24576, -16384, 24576, -16384))));
    dst += 16; src += 16;
  }
}
