export function mixUnsignedLevel(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i32x4.add(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_u(y));
    const hi = i32x4.add(i32x4.extend_high_i16x8_u(y), i32x4.extend_high_i16x8_s(x));
    v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function subtractUnsignedFloor(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i32x4.sub(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_u(y));
    const hi = i32x4.sub(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_u(y));
    v128.store(dst, i16x8.narrow_i32x4_s(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function positivePcmDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i32x4.sub(i32x4.extend_low_i16x8_s(x), i32x4.extend_low_i16x8_s(y));
    const hi = i32x4.sub(i32x4.extend_high_i16x8_s(x), i32x4.extend_high_i16x8_s(y));
    v128.store(dst, i16x8.narrow_i32x4_u(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function signedLumaDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i16x8.sub(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_u(y));
    const hi = i16x8.sub(i16x8.extend_high_i8x16_u(x), i16x8.extend_high_i8x16_u(y));
    v128.store(dst, i8x16.narrow_i16x8_s(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function subtractCenteredLuma(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i16x8.sub(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_s(y));
    const hi = i16x8.sub(i16x8.extend_high_i8x16_u(x), i16x8.extend_high_i8x16_s(y));
    v128.store(dst, i8x16.narrow_i16x8_s(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function addLumaClipped(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i16x8.add(i16x8.extend_low_i8x16_u(x), i16x8.extend_low_i8x16_u(y));
    const hi = i16x8.add(i16x8.extend_high_i8x16_u(y), i16x8.extend_high_i8x16_u(x));
    v128.store(dst, i8x16.narrow_i16x8_s(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}

export function clampLumaAboveFloor(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const lo = i16x8.sub(i16x8.extend_low_i8x16_s(x), i16x8.extend_low_i8x16_u(y));
    const hi = i16x8.sub(i16x8.extend_high_i8x16_s(x), i16x8.extend_high_i8x16_u(y));
    v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
    dst += 16; a += 16; b += 16;
  }
}
