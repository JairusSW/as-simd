// Absolute residuals for unsigned image planes and signed PCM samples.
export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.or(i8x16.sub_sat_u(x, y), i8x16.sub_sat_u(y, x)));
  }
}

export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.or(
      i8x16.sub_sat_u(v128.xor(x, i8x16.splat(-128)), v128.xor(y, i8x16.splat(-128))),
      i8x16.sub_sat_u(v128.xor(y, i8x16.splat(-128)), v128.xor(x, i8x16.splat(-128))),
    ));
  }
}

export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.or(i16x8.sub_sat_u(x, y), i16x8.sub_sat_u(y, x)));
  }
}

export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.or(
      i16x8.sub_sat_u(v128.xor(x, i16x8.splat(-32768)), v128.xor(y, i16x8.splat(-32768))),
      i16x8.sub_sat_u(v128.xor(y, i16x8.splat(-32768)), v128.xor(x, i16x8.splat(-32768))),
    ));
  }
}
