@inline
function distance<T>(a: u64, b: u64): u64 {
  const top: u64 = sizeof<T>() == 1 ? 0x8080808080808080 : 0x8000800080008000;
  const shift = sizeof<T>() * 8 - 1;
  // Bias the signed lanes into unsigned order. Bias cancels in a-b.
  if (isSigned<T>()) { a ^= top; b ^= top; }
  const different = a ^ b;
  const low = (a | top) - (b & ~top);
  const flags = ((different & b) | (~different & ~low)) & top;
  const increment = flags >> shift;
  return (low ^ (~different & top) ^ ((flags << 1) - increment)) + increment;
}

@inline
function plane<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const al = load<u64>(a + offset), ah = load<u64>(a + offset, 8);
    const bl = load<u64>(b + offset), bh = load<u64>(b + offset, 8);
    store<u64>(dst + offset, distance<T>(ah, bh), 8);
    store<u64>(dst + offset, distance<T>(al, bl));
  }
}

export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u8>(dst, a, b, blocks); }
export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i8>(dst, a, b, blocks); }
export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u16>(dst, a, b, blocks); }
export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i16>(dst, a, b, blocks); }
