const PITCH: usize = 256;

@inline function extremum<T, Max>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 4) return isBoolean<Max>() ? i32x4.max_u(a, b) : i32x4.min_u(a, b);
  if (sizeof<T>() == 2) return isBoolean<Max>() ? i16x8.max_u(a, b) : i16x8.min_u(a, b);
  return isBoolean<Max>() ? i8x16.max_u(a, b) : i8x16.min_u(a, b);
}

@inline function combine<T, Max>(a: v128, b: v128, c: v128): v128 {
  return extremum<T, Max>(extremum<T, Max>(a, b), c);
}

@inline function difference<T>(maximum: v128, minimum: v128): v128 {
  if (sizeof<T>() == 4) return i32x4.sub(maximum, minimum);
  if (sizeof<T>() == 2) return i16x8.sub(maximum, minimum);
  return i8x16.sub(maximum, minimum);
}

@inline function horizontal<T, Max>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 4) return combine<T, Max>(a,
    i32x4.shuffle(a, b, 1, 2, 3, 4), i32x4.shuffle(a, b, 2, 3, 4, 5));
  if (sizeof<T>() == 2) return combine<T, Max>(a,
    i16x8.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8), i16x8.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9));
  return combine<T, Max>(a, i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16),
    i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17));
}

@inline function window<T>(a: usize, b: usize, c: usize): v128 {
  const a0 = v128.load(a), b0 = v128.load(b), c0 = v128.load(c);
  const a1 = v128.load(a, sizeof<T>()), b1 = v128.load(b, sizeof<T>()), c1 = v128.load(c, sizeof<T>());
  const a2 = v128.load(a, 2 * sizeof<T>()), b2 = v128.load(b, 2 * sizeof<T>()), c2 = v128.load(c, 2 * sizeof<T>());
  const high = combine<T, bool>(combine<T, bool>(a0, b0, c0), combine<T, bool>(a1, b1, c1), combine<T, bool>(a2, b2, c2));
  const last = LOW_EXTRA == 0 ? c2 : v128.load(c, 2 * sizeof<T>() + LOW_EXTRA);
  const low = combine<T, i32>(combine<T, i32>(a0, b0, c0), combine<T, i32>(a1, b1, c1), combine<T, i32>(a2, b2, last));
  return difference<T>(high, low);
}

@inline function filter<T>(dst: usize, a: usize, blocks: u32): void {
  let b = a + PITCH, c = a + 2 * PITCH;
  if (HAND && blocks > 1) {
    const span = <u64>blocks * 16;
    const end = <u64>a + 2 * PITCH + span + 2 * sizeof<T>();
    const limit = <u64>memory.size() << 16;
    if (end <= limit && <u64>dst + span <= limit && (dst <= a || dst >= end)) {
      const first = v128.load(a), second = v128.load(b), third = v128.load(c);
      let high = combine<T, bool>(first, second, third);
      let low = combine<T, i32>(first, second, third);
      while (blocks > 1) {
        const x = v128.load(a, 16), y = v128.load(b, 16), z = v128.load(c, 16);
        const nextHigh = combine<T, bool>(x, y, z), nextLow = combine<T, i32>(x, y, z);
        v128.store(dst, difference<T>(horizontal<T, bool>(high, nextHigh), horizontal<T, i32>(low, nextLow)));
        high = nextHigh;
        low = nextLow;
        a += 16;
        b += 16;
        c += 16;
        dst += 16;
        blocks--;
      }
    }
  }
  while (blocks--) {
    v128.store(dst, window<T>(a, b, c));
    a += 16;
    b += 16;
    c += 16;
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
