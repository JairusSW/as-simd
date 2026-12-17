export function pcmChannelLimits(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.ge_s(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}

export function pixelKeys(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.eq(v128.load(a), v128.load(b)));
    dst += 16; a += 16; b += 16;
  }
}

export function signedPixelFlags(dst: usize, a: usize, b: usize, blocks: u32): void {
  const zero = i16x8.splat(0);
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, v128.or(i16x8.lt_s(x, y), i16x8.lt_s(y, zero)));
    dst += 16; a += 16; b += 16;
  }
}
