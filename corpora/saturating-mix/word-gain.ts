export function pcmGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    v128.store(dst, i16x8.add_sat_s(x, x));
    dst += 16; a += 16;
  }
}

export function pcmGain4(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    v128.store(dst, i16x8.add_sat_s(i16x8.add_sat_s(x, x), i16x8.add_sat_s(x, x)));
    dst += 16; a += 16;
  }
}

export function lumaGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    v128.store(dst, i8x16.add_sat_u(x, x));
    dst += 16; a += 16;
  }
}

export function lumaGain4(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    v128.store(dst, i8x16.add_sat_u(i8x16.add_sat_u(x, x), i8x16.add_sat_u(x, x)));
    dst += 16; a += 16;
  }
}
