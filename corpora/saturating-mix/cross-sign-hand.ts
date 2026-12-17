export function mixUnsignedLevel(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, v128.xor(i16x8.add_sat_u(v128.xor(x, i16x8.splat(-32768)), y), i16x8.splat(-32768)));
    dst += 16; a += 16; b += 16;
  }
}

export function subtractUnsignedFloor(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, v128.xor(i16x8.sub_sat_u(v128.xor(x, i16x8.splat(-32768)), y), i16x8.splat(-32768)));
    dst += 16; a += 16; b += 16;
  }
}

export function positivePcmDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i16x8.sub_sat_u(v128.xor(x, i16x8.splat(-32768)), v128.xor(y, i16x8.splat(-32768))));
    dst += 16; a += 16; b += 16;
  }
}

export function signedLumaDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i8x16.sub_sat_s(v128.xor(x, i8x16.splat(-128)), v128.xor(y, i8x16.splat(-128))));
    dst += 16; a += 16; b += 16;
  }
}

export function subtractCenteredLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, v128.xor(i8x16.add_sat_u(i8x16.add_sat_u(x, i8x16.splat(1)), v128.xor(y, i8x16.splat(127))), i8x16.splat(-128)));
    dst += 16; a += 16; b += 16;
  }
}

export function addLumaClipped(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i8x16.min_u(i8x16.splat(127), i8x16.add_sat_u(x, y)));
    dst += 16; a += 16; b += 16;
  }
}

export function clampLumaAboveFloor(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    v128.store(dst, i8x16.sub_sat_u(i8x16.max_s(x, i8x16.splat(0)), y));
    dst += 16; a += 16; b += 16;
  }
}
