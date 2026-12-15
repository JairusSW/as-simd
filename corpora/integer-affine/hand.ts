// Modular coefficients calculated by composing each calibration or LCG step.
export function pcgAdvance(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i64x2.add(
        i64x2.mul(x, i64x2.splat(793875393913628917)),
        i64x2.splat(-7280499659394350823),
      ),
    );
  }
}

export function lcgAdvance(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i32x4.add(i32x4.mul(x, i32x4.splat(158984081)), i32x4.splat(-1426500812)),
    );
  }
}

export function encoderPhase(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(
      dst + offset,
      i16x8.add(i16x8.mul(x, i16x8.splat(-2193)), i16x8.splat(23968)),
    );
  }
}

export function channelPhase(dst: usize, src: usize, blocks: i32): void {
  for (let i = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(dst + offset, i8x16.sub(i8x16.splat(119), x));
  }
}
