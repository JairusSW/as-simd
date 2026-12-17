const PITCH: usize = 256;

@inline function reduce<S>(a: v128, b: v128): v128 {
  if (HAND) return isSigned<S>() ? i8x16.min_s(a, b) : i8x16.max_u(a, b);
  return isSigned<S>() ? v128.and(a, b) : v128.or(a, b);
}

@inline function threshold<S>(value: v128, bound: v128): v128 {
  return isSigned<S>() ? i8x16.ge_s(value, bound) : i8x16.gt_u(value, bound);
}

@inline function column<S, Rows>(a: v128, b: v128, c: v128, d: v128, e: v128, bound: v128): v128 {
  const top = reduce<S>(HAND ? a : threshold<S>(a, bound), HAND ? b : threshold<S>(b, bound));
  const third = HAND ? c : threshold<S>(c, bound);
  if (sizeof<Rows>() == 4) return reduce<S>(top, third);
  const bottom = reduce<S>(HAND ? d : threshold<S>(d, bound), HAND ? e : threshold<S>(e, bound));
  return reduce<S>(top, reduce<S>(third, bottom));
}

@inline function filter<S, Rows, Wide>(dst: usize, a: usize, cutoff: i32, blocks: u32): void {
  let b = a + PITCH, c = b + PITCH, d = c + PITCH, e = d + PITCH;
  while (blocks--) {
    const bound = i8x16.splat(<i8>cutoff);
    const c0 = column<S, Rows>(v128.load(a, 0), v128.load(b, 0), v128.load(c, 0),
      sizeof<Rows>() == 4 ? bound : v128.load(d, 0), sizeof<Rows>() == 4 ? bound : v128.load(e, 0), bound);
    const c1 = column<S, Rows>(v128.load(a, 1), v128.load(b, 1), v128.load(c, 1),
      sizeof<Rows>() == 4 ? bound : v128.load(d, 1), sizeof<Rows>() == 4 ? bound : v128.load(e, 1), bound);
    const c2 = column<S, Rows>(v128.load(a, 2), v128.load(b, 2), v128.load(c, 2),
      sizeof<Rows>() == 4 ? bound : v128.load(d, 2), sizeof<Rows>() == 4 ? bound : v128.load(e, 2), bound);
    const c3 = column<S, Rows>(v128.load(a, 3), v128.load(b, 3), v128.load(c, 3),
      sizeof<Rows>() == 4 ? bound : v128.load(d, 3), sizeof<Rows>() == 4 ? bound : v128.load(e, 3), bound);
    const c4 = column<S, Rows>(v128.load(a, 4), v128.load(b, 4), v128.load(c, 4),
      sizeof<Rows>() == 4 ? bound : v128.load(d, 4), sizeof<Rows>() == 4 ? bound : v128.load(e, 4), bound);
    let result = reduce<S>(reduce<S>(reduce<S>(c0, c1), reduce<S>(c2, c3)), c4);
    if (isBoolean<Wide>()) {
      const c5 = column<S, Rows>(v128.load(a, 5), v128.load(b, 5), v128.load(c, 5),
        sizeof<Rows>() == 4 ? bound : v128.load(d, 5), sizeof<Rows>() == 4 ? bound : v128.load(e, 5), bound);
      const c6 = column<S, Rows>(v128.load(a, 6), v128.load(b, 6), v128.load(c, 6),
        sizeof<Rows>() == 4 ? bound : v128.load(d, 6), sizeof<Rows>() == 4 ? bound : v128.load(e, 6), bound);
      const c7 = column<S, Rows>(v128.load(a, 7), v128.load(b, 7), v128.load(c, 7),
        sizeof<Rows>() == 4 ? bound : v128.load(d, 7), sizeof<Rows>() == 4 ? bound : v128.load(e, 7), bound);
      const c8 = column<S, Rows>(v128.load(a, 8), v128.load(b, 8), v128.load(c, 8),
        sizeof<Rows>() == 4 ? bound : v128.load(d, 8), sizeof<Rows>() == 4 ? bound : v128.load(e, 8), bound);
      result = reduce<S>(result, reduce<S>(reduce<S>(c5, c6), reduce<S>(c7, c8)));
    }
    v128.store(dst, HAND ? threshold<S>(result, bound) : result);
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    if (sizeof<Rows>() != 4) {
      d += 16;
      e += 16;
    }
  }
}

export function dilateMask5x3(dst: usize, src: usize, cutoff: i32, blocks: u32): void {
  filter<u8, i32, u8>(dst, src, cutoff, blocks);
}

export function erodeMask5x5(dst: usize, src: usize, cutoff: i32, blocks: u32): void {
  filter<i8, i64, u8>(dst, src, cutoff, blocks);
}

export function dilateMask9x3(dst: usize, src: usize, cutoff: i32, blocks: u32): void {
  filter<u8, i32, bool>(dst, src, cutoff, blocks);
}
