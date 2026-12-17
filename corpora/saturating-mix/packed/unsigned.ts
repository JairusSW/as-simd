export function mix8(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_u(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}

export function difference8(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    const x = v128.load(a + offset);
    const y = v128.load(b + offset);
    v128.store(dst + offset, i8x16.sub_sat_u(x, y));
  }
}

export function mix16(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    const x = v128.load(a + offset);
    const y = v128.load(b + offset);
    v128.store(dst + offset, i16x8.add_sat_u(x, y));
  }
}

export function difference16(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    const y = v128.load(b);
    v128.store(dst, i16x8.sub_sat_u(x, y));
    dst += 16; a += 16; b += 16;
  }
}
