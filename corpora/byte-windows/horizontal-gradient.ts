@inline function range<T>(a: v128, b: v128, c: v128): v128 {
  const hi = v128.max<T>(v128.max<T>(a, b), c);
  const lo = v128.min<T>(v128.min<T>(a, b), c);
  return v128.sub<T>(hi, lo);
}

@inline function rollingRange<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 4) return range<T>(a,
    i32x4.shuffle(a, b, 1, 2, 3, 4), i32x4.shuffle(a, b, 2, 3, 4, 5));
  if (sizeof<T>() == 2) return range<T>(a,
    i16x8.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8), i16x8.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9));
  return range<T>(a,
    i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16),
    i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17));
}

@inline function filter<T>(dst: usize, src: usize, blocks: u32): void {
  if (HAND && blocks > 1) {
    const bytes = <u64>blocks * 16;
    const end = <u64>src + bytes + 2 * sizeof<T>();
    const limit = <u64>memory.size() << 16;
    if (end <= limit && <u64>dst + bytes <= limit && (dst <= src || <u64>dst >= end)) {
      let first = v128.load(src);
      while (blocks > 1) {
        const next = v128.load(src, 16);
        v128.store(dst, rollingRange<T>(first, next));
        first = next;
        src += 16;
        dst += 16;
        blocks--;
      }
    }
  }
  while (blocks--) {
    const a = v128.load(src), b = v128.load(src, sizeof<T>()), c = v128.load(src, 2 * sizeof<T>());
    if (LOW_EXTRA) {
      const hi = v128.max<T>(v128.max<T>(a, b), c);
      const lo = v128.min<T>(v128.min<T>(a, b), v128.load(src, 2 * sizeof<T>() + LOW_EXTRA));
      v128.store(dst, v128.sub<T>(hi, lo));
    } else {
      v128.store(dst, range<T>(a, b, c));
    }
    src += 16;
    dst += 16;
  }
}

export function gradient8(dst: usize, src: usize, blocks: u32): void {
  filter<u8>(dst, src, blocks);
}

export function gradient16(dst: usize, src: usize, blocks: u32): void {
  filter<u16>(dst, src, blocks);
}

export function gradient32(dst: usize, src: usize, blocks: u32): void {
  filter<u32>(dst, src, blocks);
}
