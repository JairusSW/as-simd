export function depthFloor(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const packed = i8x16.narrow_i16x8_s(v128.load(a + 16 * i), v128.load(a + 16 * i, 16));
    store<u16>(dst + i, u16(i8x16.bitmask(i8x16.ge_u(packed, i8x16.splat(64)))));
  }
  if (i < blocks) store<u8>(dst + i, u8(i16x8.bitmask(i16x8.ge_u(v128.load(a + 16 * i), i16x8.splat(64)))));
}

export function pcmNoiseGate(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const packed = i8x16.narrow_i16x8_s(v128.load(a + 16 * i), v128.load(a + 16 * i, 16));
    store<u16>(dst + i, u16(i8x16.bitmask(i8x16.lt_s(packed, i8x16.splat(-96)))));
  }
  if (i < blocks) store<u8>(dst + i, u8(i16x8.bitmask(i16x8.lt_s(v128.load(a + 16 * i), i16x8.splat(-96)))));
}

@inline function mixedSignal(a: usize, b: usize, offset: usize): v128 {
  return i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset));
}

export function pcmMixSign(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const packed = i8x16.narrow_i16x8_s(mixedSignal(a, b, 16 * i), mixedSignal(a, b, 16 * i + 16));
    store<u16>(dst + i, u16(i8x16.bitmask(packed)));
  }
  if (i < blocks) store<u8>(dst + i, u8(i16x8.bitmask(mixedSignal(a, b, 16 * i))));
}

@inline function residual(a: usize, b: usize, offset: usize): v128 {
  return i32x4.sub(v128.load(a + offset), v128.load(b + offset));
}

export function residual32Sign(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const packed = i16x8.narrow_i32x4_s(residual(a, b, 16 * i), residual(a, b, 16 * i + 16));
    store<u8>(dst + (i >> 1), u8(i16x8.bitmask(packed)));
  }
  if (i < blocks) store<u8>(dst + (i >> 1), u8(i32x4.bitmask(residual(a, b, 16 * i))));
}
