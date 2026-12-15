// The wide morphology kernels expressed with vector indices and named taps.

export function minimum5(dst: usize, src: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(src + offset);
    const b = v128.load(src + offset, 1);
    const c = v128.load(src + offset, 2);
    const d = v128.load(src + offset, 3);
    const e = v128.load(src + offset, 4);
    v128.store(dst + offset, i8x16.min_u(
      i8x16.min_u(i8x16.min_u(a, b), i8x16.min_u(c, d)), e));
  }
}

export function maximum7(dst: usize, src: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    const a = v128.load(src + offset);
    const b = v128.load(src + offset, 1);
    const c = v128.load(src + offset, 2);
    const d = v128.load(src + offset, 3);
    const e = v128.load(src + offset, 4);
    const f = v128.load(src + offset, 5);
    const g = v128.load(src + offset, 6);
    v128.store(dst + offset, i8x16.max_u(
      i8x16.max_u(i8x16.max_u(a, b), i8x16.max_u(c, d)),
      i8x16.max_u(i8x16.max_u(e, f), g)));
  }
}

export function signedMaximum7(dst: usize, src: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(src + offset);
    const b = v128.load(src + offset, 2);
    const c = v128.load(src + offset, 4);
    const d = v128.load(src + offset, 6);
    const e = v128.load(src + offset, 8);
    const f = v128.load(src + offset, 10);
    const g = v128.load(src + offset, 12);
    v128.store(dst + offset, i16x8.max_s(
      i16x8.max_s(i16x8.max_s(a, b), i16x8.max_s(c, d)),
      i16x8.max_s(i16x8.max_s(e, f), g)));
  }
}
