@inline function mapWord<Rotate, Gain>(x: u64, y: u64): u64 {
  if (isBoolean<Rotate>()) {
    const rotated = ((x & 0x1f1f1f1f1f1f1f1f) << 3) | ((x >> 5) & 0x0707070707070707);
    const top: u64 = 0x8080808080808080;
    return ((rotated | top) - (y & ~top)) ^ ((rotated ^ ~y) & top);
  }
  const top: u64 = 0x8000800080008000;
  if (isBoolean<Gain>()) {
    const shifted = (x & 0x1fff1fff1fff1fff) << 3;
    return ((shifted & ~top) + (y & ~top)) ^ ((shifted ^ y) & top);
  }
  const negative = ((x & top) >> 15) * 0xe000;
  const shifted = ((x >> 3) & 0x1fff1fff1fff1fff) | negative;
  return ((shifted | top) - (y & ~top)) ^ ((shifted ^ ~y) & top);
}

@inline function map<Rotate, Gain>(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const al = load<u64>(a), ah = load<u64>(a, 8);
    const bl = load<u64>(b), bh = load<u64>(b, 8);
    store<u64>(dst, mapWord<Rotate, Gain>(ah, bh), 8);
    store<u64>(dst, mapWord<Rotate, Gain>(al, bl));
    dst += 16; a += 16; b += 16;
  }
}

export function pcmGainShift(dst: usize, a: usize, b: usize, blocks: u32): void {
  map<i32, bool>(dst, a, b, blocks);
}

export function rotateByteDelta(dst: usize, a: usize, b: usize, blocks: u32): void {
  map<bool, i32>(dst, a, b, blocks);
}

export function pcmQuantizedResidual(dst: usize, a: usize, b: usize, blocks: u32): void {
  map<i32, i32>(dst, a, b, blocks);
}
