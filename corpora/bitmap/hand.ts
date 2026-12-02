// Load both halves before writing so shifted aliases are valid.
@inline function write(dst: usize, lo: u64, hi: u64): void {
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

@inline function selectBits(a: u64, b: u64, mask: u64): u64 {
  return b ^ ((a ^ b) & mask);
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(a) & ~load<u64>(b);
    const hi = load<u64>(a, 8) & ~load<u64>(b, 8);
    write(dst, lo, hi);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(a) ^ load<u64>(b) ^ load<u64>(dst);
    const hi = load<u64>(a, 8) ^ load<u64>(b, 8) ^ load<u64>(dst, 8);
    write(dst, lo, hi);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function bitmapSelect(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const lo = selectBits(load<u64>(a), load<u64>(b), load<u64>(dst));
    const hi = selectBits(load<u64>(a, 8), load<u64>(b, 8), load<u64>(dst, 8));
    write(dst, lo, hi);
    a += 16;
    b += 16;
    dst += 16;
  }
}
