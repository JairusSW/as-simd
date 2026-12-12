export function windowPositive(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(v128.load(src), i16x8.splat(21357)));
    dst += 16; src += 16;
  }
}

export function windowNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(i16x8.splat(-12345), v128.load(src)));
    dst += 16; src += 16;
  }
}

export function phaseReverse(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.q15mulr_sat_s(v128.load(src), i16x8.splat(-32768)));
    dst += 16; src += 16;
  }
}

export function mixWindow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_s(v128.load(dst), i16x8.q15mulr_sat_s(v128.load(src), i16x8.splat(24576))));
    dst += 16; src += 16;
  }
}
