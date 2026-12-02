// The input and output pointers can alias. Preserve the order of the
// four record operations while paying one branch and pointer update per group.
@inline function write(dst: usize, a: usize, b: usize, kind: i32): void {
  // pcmMix
  if (kind == 0) {
    v128.store(dst, i16x8.add_sat_s(v128.load(a), v128.load(b)));
    return;
  }
  // pcmResidual
  if (kind == 1) {
    v128.store(dst, i16x8.sub(v128.load(a), v128.load(b)));
    return;
  }
  // pcmMagnitude
  if (kind == 2) {
    v128.store(dst, i16x8.abs(v128.load(a)));
    return;
  }
  // lumaBrightness
  if (kind == 3) {
    v128.store(dst, i8x16.add_sat_u(v128.load(a), i8x16.splat(24)));
    return;
  }
  // lumaBlend
  if (kind == 4) {
    v128.store(dst, i8x16.avgr_u(v128.load(a), v128.load(b)));
    return;
  }
  // thresholdImage
  if (kind == 5) {
    v128.store(dst, i8x16.gt_u(v128.load(a), i8x16.splat(95)));
    return;
  }
  // morphologyHorizontalMax
  if (kind == 6) {
    v128.store(
      dst,
      i8x16.max_u(i8x16.max_u(v128.load(a), v128.load(a, 1)), v128.load(a, 2)),
    );
    return;
  }
  // bitmapDifference
  if (kind == 7) {
    v128.store(dst, v128.andnot(v128.load(a), v128.load(b)));
    return;
  }
  // raidParity
  if (kind == 8) {
    v128.store(
      dst,
      v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)),
    );
    return;
  }
  // vectorGain
  if (kind == 9) {
    v128.store(dst, f32x4.mul(v128.load(a), f32x4.splat(0.75)));
    return;
  }
  // vectorBias
  if (kind == 10) {
    v128.store(dst, f32x4.add(v128.load(a), f32x4.splat(1.25)));
    return;
  }
  // complexConjugate
  if (kind == 11) {
    v128.store(
      dst,
      v128.xor(v128.load(a), i32x4(0, i32.MIN_VALUE, 0, i32.MIN_VALUE)),
    );
    return;
  }
  // packedByteSwap
  if (kind == 12) {
    const x = v128.load(a);
    v128.store(
      dst,
      i8x16.shuffle(x, x, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12),
    );
    return;
  }
}

@inline function apply(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
  kind: i32,
): void {
  while (blocks >= 4) {
    write(dst, a, b, kind);
    write(dst + 16, a + 16, b + 16, kind);
    write(dst + 32, a + 32, b + 32, kind);
    write(dst + 48, a + 48, b + 48, kind);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    write(dst, a, b, kind);
    dst += 16;
    a += 16;
    b += 16;
  }
}
export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 0);
}
export function pcmResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 1);
}
export function pcmMagnitude(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 2);
}
export function lumaBrightness(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 3);
}
export function lumaBlend(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 4);
}
export function thresholdImage(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 5);
}
export function morphologyHorizontalMax(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 6);
}
export function bitmapDifference(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 7);
}
export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 8);
}
export function vectorGain(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 9);
}
export function vectorBias(dst: usize, a: usize, b: usize, blocks: u32): void {
  apply(dst, a, b, blocks, 10);
}
export function complexConjugate(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 11);
}
export function packedByteSwap(
  dst: usize,
  a: usize,
  b: usize,
  blocks: u32,
): void {
  apply(dst, a, b, blocks, 12);
}
