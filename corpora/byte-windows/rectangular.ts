const PITCH: usize = 256;

@inline function extremum<T, Min>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 2) return i16x8.max_s(a, b);
  return isBoolean<Min>() ? i8x16.min_u(a, b) : i8x16.max_u(a, b);
}

@inline function column<T, Min>(a: v128, b: v128, c: v128, d: v128, e: v128): v128 {
  return extremum<T, Min>(extremum<T, Min>(extremum<T, Min>(extremum<T, Min>(a, b), c), d), e);
}

@inline function loadColumn<T, Min>(a: usize, b: usize, c: usize, d: usize, e: usize, off: usize): v128 {
  return column<T, Min>(v128.load(a + off), v128.load(b + off), v128.load(c + off),
    v128.load(d + off), v128.load(e + off));
}

@inline function merge<T, Min>(a: v128, b: v128, distance: u32): v128 {
  let shifted: v128;
  if (sizeof<T>() == 2) {
    shifted = distance == 1 ? i16x8.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8)
      : i16x8.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9);
  } else {
    shifted = distance == 1 ? i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)
      : i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
  }
  return extremum<T, Min>(a, shifted);
}

@inline function plainWindow<T, Min>(a: usize, b: usize, c: usize, d: usize, e: usize): v128 {
  const first = column<T, Min>(v128.load(a), v128.load(b), v128.load(c), v128.load(d), v128.load(e));
  const second = column<T, Min>(v128.load(a, sizeof<T>()), v128.load(b, sizeof<T>()),
    v128.load(c, sizeof<T>()), v128.load(d, sizeof<T>()), v128.load(e, sizeof<T>()));
  const third = column<T, Min>(v128.load(a, 2 * sizeof<T>()), v128.load(b, 2 * sizeof<T>()),
    v128.load(c, 2 * sizeof<T>()), v128.load(d, 2 * sizeof<T>()), v128.load(e, 2 * sizeof<T>()));
  const fourth = column<T, Min>(v128.load(a, 3 * sizeof<T>()), v128.load(b, 3 * sizeof<T>()),
    v128.load(c, 3 * sizeof<T>()), v128.load(d, 3 * sizeof<T>()), v128.load(e, 3 * sizeof<T>()));
  const fifth = column<T, Min>(v128.load(a, 4 * sizeof<T>()), v128.load(b, 4 * sizeof<T>()),
    v128.load(c, 4 * sizeof<T>()), v128.load(d, 4 * sizeof<T>()), v128.load(e, 4 * sizeof<T>()));
  return extremum<T, Min>(extremum<T, Min>(first, second),
    extremum<T, Min>(third, extremum<T, Min>(fourth, fifth)));
}

@inline function filter<T, Min>(dst: usize, a: usize, blocks: u32): void {
  let b = a + PITCH, c = a + 2 * PITCH, d = a + 3 * PITCH, e = a + 4 * PITCH;
  if (HAND && blocks > 3) {
    const span = <u64>blocks * 16;
    const end = <u64>a + 4 * PITCH + span + 4 * sizeof<T>();
    const limit = <u64>memory.size() << 16;
    if (end <= limit && <u64>dst + span <= limit && (dst <= a || dst >= end)) {
      const first = loadColumn<T, Min>(a, b, c, d, e, 0);
      const second = loadColumn<T, Min>(a, b, c, d, e, 16);
      let third = loadColumn<T, Min>(a, b, c, d, e, 32);
      const pair = merge<T, Min>(first, second, 1);
      let nextPair = merge<T, Min>(second, third, 1);
      let triple = merge<T, Min>(pair, nextPair, 1);
      while (blocks > 3) {
        const fourth = loadColumn<T, Min>(a, b, c, d, e, 48);
        const newPair = merge<T, Min>(third, fourth, 1);
        const newTriple = merge<T, Min>(nextPair, newPair, 1);
        v128.store(dst, merge<T, Min>(triple, newTriple, 2));
        third = fourth;
        nextPair = newPair;
        triple = newTriple;
        a += 16;
        b += 16;
        c += 16;
        d += 16;
        e += 16;
        dst += 16;
        blocks--;
      }
    }
  }
  while (blocks--) {
    v128.store(dst, plainWindow<T, Min>(a, b, c, d, e));
    a += 16;
    b += 16;
    c += 16;
    d += 16;
    e += 16;
    dst += 16;
  }
}

export function dilate5x5(dst: usize, src: usize, blocks: u32): void {
  filter<u8, i32>(dst, src, blocks);
}

export function erode5x5(dst: usize, src: usize, blocks: u32): void {
  filter<u8, bool>(dst, src, blocks);
}

export function signedPeak5x5(dst: usize, src: usize, blocks: u32): void {
  filter<i16, i32>(dst, src, blocks);
}
