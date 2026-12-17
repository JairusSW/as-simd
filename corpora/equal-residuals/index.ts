export function pcmResidual(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcmClippedResidual(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.sub_sat_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function byteResidual(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function xorResidual(dst: usize, a: usize, b: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
