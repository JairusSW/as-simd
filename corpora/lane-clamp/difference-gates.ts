// Compare two sample planes through a clipped difference or its direct gate.
export function lumaIncrease(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i8x16.gt_u(v128.load(a), v128.load(b)));
    else v128.store(dst, i8x16.ne(i8x16.splat(0), i8x16.sub_sat_u(v128.load(a), v128.load(b))));
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function signedPixelMatch(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, i8x16.eq(v128.load(a), v128.load(b)));
    else v128.store(dst, i8x16.eq(i8x16.sub_sat_s(v128.load(a), v128.load(b)), i8x16.splat(0)));
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function pcmFalling(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, v128.lt<i16>(v128.load(a), v128.load(b)));
    else v128.store(dst, v128.gt<i16>(v128.splat<i16>(0), v128.sub_sat<i16>(v128.load(a), v128.load(b))));
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function depthAtMost(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    if (HAND) v128.store(dst, v128.le<u16>(v128.load(a), v128.load(b)));
    else v128.store(dst, v128.eq<i16>(v128.sub_sat<u16>(v128.load(a), v128.load(b)), v128.splat<i16>(0)));
    a += 16;
    b += 16;
    dst += 16;
  }
}
