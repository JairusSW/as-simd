export function mix16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_s(v128.load(src), v128.load(mix)));
    dst += 16;
    src += 16;
    mix += 16;
  }
}

export function difference16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_s(v128.load(src), v128.load(mix)));
    dst += 16;
    src += 16;
    mix += 16;
  }
}

export function mix8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_s(v128.load(src), v128.load(mix)));
    dst += 16;
    src += 16;
    mix += 16;
  }
}

export function difference8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub_sat_s(v128.load(src), v128.load(mix)));
    dst += 16;
    src += 16;
    mix += 16;
  }
}
