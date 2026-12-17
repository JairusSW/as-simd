// A horizontal gradient is the range of pixels within one window.
@inline function range5<T>(a: v128, b: v128, c: v128, d: v128, e: v128): v128 {
  const high = HAND
    ? v128.max<T>(v128.max<T>(v128.max<T>(a, b), c), v128.max<T>(d, e))
    : v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(a, b), c), d), e);
  const low = HAND
    ? v128.min<T>(v128.min<T>(v128.min<T>(a, b), c), v128.min<T>(d, e))
    : v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(a, b), c), d), e);
  return v128.sub<T>(high, low);
}

@inline function range7<T>(a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128): v128 {
  const high = HAND
    ? v128.max<T>(v128.max<T>(v128.max<T>(a, b), v128.max<T>(c, d)), v128.max<T>(v128.max<T>(e, f), g))
    : v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(a, b), c), d), e), f), g);
  const low = HAND
    ? v128.min<T>(v128.min<T>(v128.min<T>(a, b), v128.min<T>(c, d)), v128.min<T>(v128.min<T>(e, f), g))
    : v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(a, b), c), d), e), f), g);
  return v128.sub<T>(high, low);
}

@inline function range9<T>(a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128, h: v128, i: v128): v128 {
  const high = HAND
    ? v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(a, b), c), v128.max<T>(d, e)), v128.max<T>(v128.max<T>(f, g), v128.max<T>(h, i)))
    : v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(v128.max<T>(a, b), c), d), e), f), g), h), i);
  const low = HAND
    ? v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(a, b), c), v128.min<T>(d, e)), v128.min<T>(v128.min<T>(f, g), v128.min<T>(h, i)))
    : v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(v128.min<T>(a, b), c), d), e), f), g), h), i);
  return v128.sub<T>(high, low);
}

export function gradientGray9(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, range9<u8>(
      v128.load(src), v128.load(src, 1), v128.load(src, 2), v128.load(src, 3),
      v128.load(src, 4), v128.load(src, 5), v128.load(src, 6), v128.load(src, 7), v128.load(src, 8)));
    src += 16;
    dst += 16;
  }
}

export function gradientSigned7(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, range7<i16>(
      v128.load(src), v128.load(src, 2), v128.load(src, 4), v128.load(src, 6),
      v128.load(src, 8), v128.load(src, 10), v128.load(src, 12)));
    src += 16;
    dst += 16;
  }
}

export function gradientDepth5(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, range5<u32>(
      v128.load(src), v128.load(src, 4), v128.load(src, 8), v128.load(src, 12),
      v128.load(src, 16)));
    src += 16;
    dst += 16;
  }
}

export function gradientRGBA5(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, range5<u8>(
      v128.load(src), v128.load(src, 4), v128.load(src, 8), v128.load(src, 12),
      v128.load(src, 16)));
    src += 16;
    dst += 16;
  }
}
