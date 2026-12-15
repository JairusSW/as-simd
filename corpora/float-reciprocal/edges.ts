export function nonPowerOfTwo(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4(256, 255, 3, 1)));
    dst += 16;
    src += 16;
  }
}

export function nearPowerOfTwo(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f64x2.div(v128.load(src), f64x2(2.0000000000000004, 0.5)));
    dst += 16;
    src += 16;
  }
}

export function underflowAndOverflow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const divisor = i64x2(0x0008000000000000, 0x7fe0000000000000);
    v128.store(dst, f64x2.div(v128.load(src), divisor));
    dst += 16;
    src += 16;
  }
}

export function extremeReciprocal(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), i32x4(1, 0x7f000000, 0, 0x3f800000)));
    dst += 16;
    src += 16;
  }
}

let divisor: v128 = f32x4.splat(2);

export function updateDivisor(): void {
  divisor = f32x4.splat(3);
}

export function mutableDivisor(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), divisor));
    dst += 16;
    src += 16;
  }
}
