export function applyLumaOffset(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const adjusted = v128.xor(i8x16.add_sat_s(v128.xor(x, i8x16.splat(-128)), y), i8x16.splat(-128));
    v128.store(dst, adjusted);
    dst += 16; a += 16; b += 16;
  }
}

export function removeLumaOffset(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const adjusted = v128.xor(i8x16.sub_sat_s(v128.xor(x, i8x16.splat(-128)), y), i8x16.splat(-128));
    v128.store(dst, adjusted);
    dst += 16; a += 16; b += 16;
  }
}

export function combineLumaResiduals(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const sumPlusOne = i8x16.sub_sat_u(v128.xor(x, i8x16.splat(-128)), v128.xor(y, i8x16.splat(127)));
    v128.store(dst, i8x16.sub_sat_u(sumPlusOne, i8x16.splat(1)));
    dst += 16; a += 16; b += 16;
  }
}

export function mixOffsetPcm(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const adjusted = v128.xor(i16x8.add_sat_s(v128.xor(x, i16x8.splat(-32768)), y), i16x8.splat(-32768));
    v128.store(dst, adjusted);
    dst += 16; a += 16; b += 16;
  }
}

export function removePcmBias(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const adjusted = v128.xor(i16x8.sub_sat_s(v128.xor(x, i16x8.splat(-32768)), y), i16x8.splat(-32768));
    v128.store(dst, adjusted);
    dst += 16; a += 16; b += 16;
  }
}

export function combinePcmResiduals(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    const sumPlusOne = i16x8.sub_sat_u(v128.xor(x, i16x8.splat(-32768)), v128.xor(y, i16x8.splat(32767)));
    v128.store(dst, i16x8.sub_sat_u(sumPlusOne, i16x8.splat(1)));
    dst += 16; a += 16; b += 16;
  }
}
