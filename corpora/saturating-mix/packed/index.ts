@inline function clamp(a: u64, wrapped: u64, overflow: u64, top: u64, shift: i32): u64 {
  if (PACKED_MODE == 1) {
    const all = (u64(2) << shift) - 1;
    const mask = (overflow >> shift) * all;
    const limit = (((a & top) >> shift) * all) ^ ~top;
    return wrapped ^ ((wrapped ^ limit) & mask);
  }
  const positive = overflow & ~a;
  const clearLow = overflow - (overflow >> shift);
  return ((wrapped ^ overflow) & ~clearLow) | (positive - (positive >> shift));
}

@inline function halves<T, Sub>(
  dst: usize, a: u64, c: u64, b: u64, d: u64,
): void {
  const top: u64 = sizeof<T>() == 1 ? 0x8080808080808080 : 0x8000800080008000;
  const shift: i32 = sizeof<T>() * 8 - 1;
  const ab = a ^ b, cd = c ^ d;
  const left = isBoolean<Sub>() ? (a | top) - (b & ~top) : (a & ~top) + (b & ~top);
  const right = isBoolean<Sub>() ? (c | top) - (d & ~top) : (c & ~top) + (d & ~top);
  const lo = left ^ ((isBoolean<Sub>() ? ~ab : ab) & top);
  const hi = right ^ ((isBoolean<Sub>() ? ~cd : cd) & top);
  const ovLo = (a ^ left) & (isBoolean<Sub>() ? ab : ~ab) & top;
  const ovHi = (c ^ right) & (isBoolean<Sub>() ? cd : ~cd) & top;
  if (PACKED_MODE == 3 && (ovLo | ovHi) == 0) {
    store<u64>(dst, hi, 8);
    store<u64>(dst, lo);
  } else {
    store<u64>(dst, clamp(c, hi, ovHi, top, shift), 8);
    store<u64>(dst, clamp(a, lo, ovLo, top, shift));
  }
}

@inline function process<T, Sub>(dst: usize, src: usize, mix: usize, blocks: u32): void {
  while (blocks--) {
    halves<T, Sub>(dst, load<u64>(src), load<u64>(src, 8), load<u64>(mix), load<u64>(mix, 8));
    dst += 16;
    src += 16;
    mix += 16;
  }
}

export function mix16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  process<i16, i32>(dst, src, mix, blocks);
}

export function difference16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  process<i16, bool>(dst, src, mix, blocks);
}

export function mix8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  process<i8, i32>(dst, src, mix, blocks);
}

export function difference8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  process<i8, bool>(dst, src, mix, blocks);
}
