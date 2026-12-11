@inline function zeroBytes(word: u64): u64 {
  const low: u64 = 0x7f7f7f7f7f7f7f7f;
  return ~(((word & low) + low) | word) & 0x8080808080808080;
}

@inline function zeroHalfwords(word: u64): u64 {
  const low: u64 = 0x7fff7fff7fff7fff;
  return ~(((word & low) + low) | word) & 0x8000800080008000;
}

export function containsNulOrFF(ptr: usize, blocks: u32): bool {
  for (let i: u32 = 0; i < blocks; i++, ptr += 16) {
    const a = load<u64>(ptr), b = load<u64>(ptr, 8);
    if (zeroBytes(a) | zeroBytes(~a) | zeroBytes(b) | zeroBytes(~b)) return true;
  }
  return false;
}

export function containsNulOrFFFF(ptr: usize, blocks: u32): bool {
  for (let i: u32 = 0; i < blocks; i++, ptr += 16) {
    const a = load<u64>(ptr), b = load<u64>(ptr, 8);
    if (zeroHalfwords(a) | zeroHalfwords(~a) | zeroHalfwords(b) | zeroHalfwords(~b)) return true;
  }
  return false;
}
