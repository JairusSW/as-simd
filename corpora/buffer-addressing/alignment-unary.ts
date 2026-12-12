export function attenuatePcm(dst: usize, input: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.shr_s(v128.load(input), 2));
    dst += 16;
    input += 16;
  }
}

export function clipFloatUpper(dst: usize, input: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.min(v128.load(input), f32x4.splat(0.75)));
    dst += 16;
    input += 16;
  }
}

export function gateFloatUpper(dst: usize, input: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.gt(v128.load(input), f32x4.splat(0.75)));
    dst += 16;
    input += 16;
  }
}

export function limitCounter(dst: usize, input: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i64x2.shr_u(v128.load(input), 40));
    dst += 16;
    input += 16;
  }
}
