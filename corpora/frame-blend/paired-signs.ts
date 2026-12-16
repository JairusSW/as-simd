export function depthFloor(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const lo = i16x8.bitmask(i16x8.ge_u(v128.load(a + 16 * i), i16x8.splat(64)));
    const hi = i16x8.bitmask(i16x8.ge_u(v128.load(a + 16 * i, 16), i16x8.splat(64)));
    store<u16>(dst + i, u16(lo | (hi << 8)));
  }
  if (i < blocks) {
    const lo = i16x8.bitmask(i16x8.ge_u(v128.load(a + 16 * i), i16x8.splat(64)));
    store<u8>(dst + i, u8(lo));
  }
}

export function pcmNoiseGate(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const lo = i16x8.bitmask(i16x8.lt_s(v128.load(a + 16 * i), i16x8.splat(-96)));
    const hi = i16x8.bitmask(i16x8.lt_s(v128.load(a + 16 * i, 16), i16x8.splat(-96)));
    store<u16>(dst + i, u16(lo | (hi << 8)));
  }
  if (i < blocks) {
    const lo = i16x8.bitmask(i16x8.lt_s(v128.load(a + 16 * i), i16x8.splat(-96)));
    store<u8>(dst + i, u8(lo));
  }
}

@inline function mixedSignal(a: usize, b: usize, offset: usize): v128 {
  return i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset));
}

export function pcmMixSign(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const lo = i16x8.bitmask(i16x8.lt_s(mixedSignal(a, b, 16 * i), i16x8.splat(0)));
    const hi = i16x8.bitmask(i16x8.lt_s(mixedSignal(a, b, 16 * i + 16), i16x8.splat(0)));
    store<u16>(dst + i, u16(lo | (hi << 8)));
  }
  if (i < blocks) {
    const lo = i16x8.bitmask(i16x8.lt_s(mixedSignal(a, b, 16 * i), i16x8.splat(0)));
    store<u8>(dst + i, u8(lo));
  }
}

@inline function residual(a: usize, b: usize, offset: usize): v128 {
  return i32x4.sub(v128.load(a + offset), v128.load(b + offset));
}

export function residual32Sign(dst: usize, a: usize, b: usize, blocks: usize): void {
  let i: usize = 0;
  for (; i + 1 < blocks; i += 2) {
    const lo = i32x4.bitmask(i32x4.lt_s(residual(a, b, 16 * i), i32x4.splat(0)));
    const hi = i32x4.bitmask(i32x4.lt_s(residual(a, b, 16 * i + 16), i32x4.splat(0)));
    store<u8>(dst + (i >> 1), u8(lo | (hi << 4)));
  }
  if (i < blocks) {
    const lo = i32x4.bitmask(i32x4.lt_s(residual(a, b, 16 * i), i32x4.splat(0)));
    store<u8>(dst + (i >> 1), u8(lo));
  }
}
