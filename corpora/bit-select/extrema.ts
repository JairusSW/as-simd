// Clamp two input streams lane by lane using the comparison as a bit mask.
@inline function blend<T>(dst: usize, a: usize, b: usize, n: u32): void {
  while (n--) {
    const x = v128.load(a), y = v128.load(b);
    const mask = isSigned<T>() ? v128.gt<T>(x, y) : v128.lt<T>(x, y);
    const value = HAND ? (isSigned<T>() ? v128.min<T>(x, y) : v128.max<T>(x, y))
      : AND_NOT ? v128.or(v128.and(y, mask), v128.andnot(x, mask))
      : MASK_FIRST ? v128.xor(x, v128.and(mask, v128.xor(x, y)))
      : v128.xor(x, v128.and(v128.xor(x, y), mask));
    v128.store(dst, value);
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function peakPixels(dst: usize, a: usize, b: usize, n: u32): void {
  blend<u8>(dst, a, b, n);
}
export function floorSamples(dst: usize, a: usize, b: usize, n: u32): void {
  blend<i16>(dst, a, b, n);
}
export function peakCounters(dst: usize, a: usize, b: usize, n: u32): void {
  blend<u32>(dst, a, b, n);
}
