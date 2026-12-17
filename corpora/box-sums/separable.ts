@inline function add<T>(a: v128, b: v128): v128 {
  return sizeof<T>() == 2 ? i16x8.add(a, b) : i32x4.add(a, b);
}

@inline function mul<T>(a: v128, weight: i16): v128 {
  return sizeof<T>() == 2 ? i16x8.mul(a, i16x8.splat(weight)) : i32x4.mul(a, i32x4.splat(weight));
}

@inline function column<T, Edge>(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  const outside = add<T>(v128.load(a + offset), v128.load(d + offset));
  const inside = add<T>(v128.load(b + offset), v128.load(c + offset));
  return add<T>(outside, mul<T>(inside, isBoolean<Edge>() ? 2 : 3));
}

@inline function window<T>(lo: v128, hi: v128, tap: i32): v128 {
  if (sizeof<T>() == 2) {
    if (tap == 1) return i16x8.shuffle(lo, hi, 1, 2, 3, 4, 5, 6, 7, 8);
    if (tap == 2) return i16x8.shuffle(lo, hi, 2, 3, 4, 5, 6, 7, 8, 9);
    if (tap == 3) return i16x8.shuffle(lo, hi, 3, 4, 5, 6, 7, 8, 9, 10);
    return i16x8.shuffle(lo, hi, 4, 5, 6, 7, 8, 9, 10, 11);
  }
  if (tap == 1) return i32x4.shuffle(lo, hi, 1, 2, 3, 4);
  if (tap == 2) return i32x4.shuffle(lo, hi, 2, 3, 4, 5);
  if (tap == 3) return i32x4.shuffle(lo, hi, 3, 4, 5, 6);
  return hi;
}

@inline function finish<T, Edge>(first: v128, second: v128, fourth: v128, fifth: v128, middle: v128): v128 {
  if (isBoolean<Edge>()) return i16x8.sub(i16x8.add(fourth, fifth), i16x8.add(first, second));
  const outer = add<T>(first, fifth);
  const inner = add<T>(second, fourth);
  const sum = add<T>(outer, add<T>(mul<T>(inner, sizeof<T>() == 2 ? 4 : 2), mul<T>(middle, sizeof<T>() == 2 ? 6 : 3)));
  if (sizeof<T>() == 2) return i16x8.shr_u(i16x8.add(sum, i16x8.splat(64)), 7);
  return sum;
}

@inline function safe(dst: usize, src: usize, bytes: u64, limit: u64): bool {
  const end = u64(src) + bytes;
  return end <= limit && (dst <= src || end <= u64(dst));
}

@inline function stream<T, Edge>(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const step = sizeof<T>();
  if (HAND && blocks > 2) {
    const span = u64(blocks) << 4;
    const footprint = span + u64(4 * step);
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit &&
        safe(dst, a, footprint, limit) && safe(dst, b, footprint, limit) &&
        safe(dst, c, footprint, limit) && safe(dst, d, footprint, limit)) {
      let lo = column<T, Edge>(a, b, c, d, 0);
      while (blocks > 1) {
        const hi = column<T, Edge>(a, b, c, d, 16);
        const middle = isBoolean<Edge>() ? lo : window<T>(lo, hi, 2);
        v128.store(dst, finish<T, Edge>(lo, window<T>(lo, hi, 1), window<T>(lo, hi, 3), window<T>(lo, hi, 4), middle));
        lo = hi;
        dst += 16; a += 16; b += 16; c += 16; d += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    const first = column<T, Edge>(a, b, c, d, 0), second = column<T, Edge>(a, b, c, d, step);
    const fourth = column<T, Edge>(a, b, c, d, 3 * step), fifth = column<T, Edge>(a, b, c, d, 4 * step);
    const middle = isBoolean<Edge>() ? first : column<T, Edge>(a, b, c, d, 2 * step);
    v128.store(dst, finish<T, Edge>(first, second, fourth, fifth, middle));
    dst += 16; a += 16; b += 16; c += 16; d += 16;
  }
}

export function smoothHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16, i32>(dst, a, b, c, d, blocks);
}

export function gradientHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16, bool>(dst, a, b, c, d, blocks);
}

export function tentWords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u32, i32>(dst, a, b, c, d, blocks);
}
