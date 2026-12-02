// Input spans contain one vector per block. Output spans have the same length.
// Each operation advances all pointers in lockstep.

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.add_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcmResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcmMagnitude(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.abs(v128.load(a)));
    dst += 16;
    a += 16;
  }
}

export function lumaBrightness(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.add_sat_u(v128.load(a), i8x16.splat(24)));
    dst += 16;
    a += 16;
  }
}

export function lumaBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.avgr_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function thresholdImage(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.gt_u(v128.load(a), i8x16.splat(95)));
    dst += 16;
    a += 16;
  }
}

export function morphologyHorizontalMax(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(a), v128.load(a, 1)), v128.load(a, 2)));
    dst += 16;
    a += 16;
  }
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function vectorGain(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.mul(v128.load(a), f32x4.splat(0.75)));
    dst += 16;
    a += 16;
  }
}

export function vectorBias(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, f32x4.add(v128.load(a), f32x4.splat(1.25)));
    dst += 16;
    a += 16;
  }
}

export function complexConjugate(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(a), i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE)));
    dst += 16;
    a += 16;
  }
}

export function packedByteSwap(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    v128.store(dst, i8x16.shuffle(x, x, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12));
    dst += 16;
    a += 16;
  }
}
