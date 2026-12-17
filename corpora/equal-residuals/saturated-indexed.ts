export function signedBytes(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    v128.store(dst + offset, i8x16.sub_sat_s(left, right));
  }
}

export function unsignedBytes(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.sub_sat_u(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function signedHalfwords(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.sub_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function unsignedHalfwords(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.sub_sat_u(v128.load(a + offset), v128.load(b + offset)));
  }
}
