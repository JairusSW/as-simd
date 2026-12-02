// A bitmap set difference. Load both words before either store so each
// iteration has the same aliasing behavior as a single vector operation.
@inline function scalar(dst: usize, a: usize, b: usize): void {
  const low = load<u64>(a) & ~load<u64>(b);
  const high = load<u64>(a, 8) & ~load<u64>(b, 8);
  store<u64>(dst, low);
  store<u64>(dst, high, 8);
}

@inline function vector(dst: usize, a: usize, b: usize): void {
  v128.store(dst, v128.andnot(v128.load(a), v128.load(b)));
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks >= 4) {
    vector(dst, a, b);
    scalar(dst + 16, a + 16, b + 16);
    vector(dst + 32, a + 32, b + 32);
    scalar(dst + 48, a + 48, b + 48);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    vector(dst, a, b);
    dst += 16;
    a += 16;
    b += 16;
  }
}
