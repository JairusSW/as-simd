@inline function combine(word: u64, flip: u64, bias: u64): u64 {
  const mask: u64 = 0x00ff00ff00ff00ff;
  const sign: u64 = 0x8000800080008000;
  const x = word ^ flip;
  const sum = (x & mask) + ((x >> 8) & mask);
  return ((sum | sign) - bias) ^ sign;
}

export function stereoSum(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, combine(lo, 0x8080808080808080, 0x0100010001000100));
    store<u64>(dst, combine(hi, 0x8080808080808080, 0x0100010001000100), 8);
    src += 16;
    dst += 16;
  }
}

export function stereoMidSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, combine(lo, 0x7f8080807f808080, 0x00ff010000ff0100));
    store<u64>(dst, combine(hi, 0x7f8080807f808080, 0x00ff010000ff0100), 8);
    src += 16;
    dst += 16;
  }
}

@inline function interpolate(word: u64): u64 {
  const mask: u64 = 0x00ff00ff00ff00ff;
  return (((word & mask) * 3) + ((word >> 8) & mask)) << 4;
}

export function interpolateLuma(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, interpolate(lo));
    store<u64>(dst, interpolate(hi), 8);
    src += 16;
    dst += 16;
  }
}
