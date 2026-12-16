// Equal calibration coefficients applied independently to two input streams.
export function counterMerge(dst: usize, a: usize, b: usize, blocks: u32): void {
  const weights = i64x2(0x9e3779b185ebca87, 0xc2b2ae3d27d4eb4f);
  while (blocks--) {
    const x = v128.load(a);
    const y = v128.load(b);
    v128.store(dst, HAND ? i64x2.mul(i64x2.add(x, y), weights) :
      i64x2.add(i64x2.mul(x, weights), i64x2.mul(y, weights)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function counterResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  const weight = i64x2.splat(-0x40a7b892e31b1a47);
  while (blocks--) {
    const x = v128.load(a);
    const y = v128.load(b);
    v128.store(dst, HAND ? i64x2.mul(i64x2.sub(x, y), weight) :
      i64x2.sub(i64x2.mul(weight, x), i64x2.mul(y, weight)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function sensorSum(dst: usize, a: usize, b: usize, blocks: u32): void {
  const weights = i32x4(511, -257, 827, -43);
  while (blocks--) {
    const x = v128.load(a);
    const y = v128.load(b);
    const scaled = HAND ? i32x4.mul(i32x4.add(x, y), weights) :
      i32x4.add(i32x4.mul(x, weights), i32x4.mul(y, weights));
    v128.store(dst, i32x4.add(scaled, i32x4.splat(3000)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcmDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  const scale = i16x8.splat(-929);
  while (blocks--) {
    const x = v128.load(a);
    const y = v128.load(b);
    v128.store(dst, HAND ? i16x8.mul(i16x8.sub(x, y), scale) :
      i16x8.sub(i16x8.mul(x, scale), i16x8.mul(scale, y)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
