@inline function difference(word: u64, xor: u64, scale: u64): u64 {
  const even: u64 = 0x00ff00ff00ff00ff;
  const top: u64 = 0x8000800080008000;
  const x = word ^ xor;
  const sum = ((x & even) + ((x >> 8) & even)) * scale;
  // Each scaled sum is at most 32640, so its sign bit is available
  // to absorb the borrow from subtracting the recentering bias.
  return ((sum | top) - 0x00ff00ff00ff00ff * scale) ^ top;
}

export function stereoDifference(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, difference(lo, 0x7f807f807f807f80, 1));
    store<u64>(dst, difference(hi, 0x7f807f807f807f80, 1), 8);
    dst += 16;
    src += 16;
  }
}

export function pixelGradient(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, difference(lo, 0xff00ff00ff00ff00, 64));
    store<u64>(dst, difference(hi, 0xff00ff00ff00ff00, 64), 8);
    dst += 16;
    src += 16;
  }
}
