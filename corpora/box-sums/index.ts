@inline function add<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 1) return i8x16.add(a, b);
  if (sizeof<T>() == 2) return i16x8.add(a, b);
  return i32x4.add(a, b);
}

@inline function column<T>(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  return add<T>(add<T>(v128.load(a + offset), v128.load(b + offset)),
    add<T>(v128.load(c + offset), v128.load(d + offset)));
}

@inline function shifted(a: v128, b: v128, offset: usize): v128 {
  if (offset == 1) return i8x16.shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
  if (offset == 2) return i8x16.shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
  if (offset == 3) return i8x16.shuffle(a, b, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18);
  if (offset == 4) return i32x4.shuffle(a, b, 1, 2, 3, 4);
  if (offset == 6) return i16x8.shuffle(a, b, 3, 4, 5, 6, 7, 8, 9, 10);
  if (offset == 8) return i32x4.shuffle(a, b, 2, 3, 4, 5);
  if (offset == 10) return i16x8.shuffle(a, b, 5, 6, 7, 8, 9, 10, 11, 12);
  return i32x4.shuffle(a, b, 3, 4, 5, 6);
}

@inline function finish(sum: v128, rounded: bool): v128 {
  return rounded ? i16x8.shr_u(i16x8.add(sum, i16x8.splat(8)), 4) : sum;
}

@inline function stream<T>(dst: usize, a: usize, b: usize, c: usize, d: usize,
  blocks: u32, taps: usize, rounded: bool): void {
  const lane = sizeof<T>();
  if (HAND && blocks > 1) {
    const span = u64(blocks) << 4;
    const footprint = span + u64((taps - 1) * lane);
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && checked(dst, a, footprint, limit) &&
        checked(dst, b, footprint, limit) && checked(dst, c, footprint, limit) &&
        checked(dst, d, footprint, limit)) {
      let current = column<T>(a, b, c, d, 0);
      while (blocks > 1) {
        const next = column<T>(a, b, c, d, 16);
        let sum = add<T>(add<T>(current, shifted(current, next, lane)), shifted(current, next, 2 * lane));
        if (taps >= 4) sum = add<T>(sum, shifted(current, next, 3 * lane));
        if (taps >= 5) sum = add<T>(sum, shifted(current, next, 4 * lane));
        if (taps >= 6) sum = add<T>(sum, shifted(current, next, 5 * lane));
        if (taps >= 7) sum = add<T>(sum, shifted(current, next, 6 * lane));
        v128.store(dst, finish(sum, rounded));
        current = next;
        dst += 16;
        a += 16;
        b += 16;
        c += 16;
        d += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    let sum = add<T>(add<T>(column<T>(a, b, c, d, 0), column<T>(a, b, c, d, lane)),
      column<T>(a, b, c, d, 2 * lane));
    if (taps >= 4) sum = add<T>(sum, column<T>(a, b, c, d, 3 * lane));
    if (taps >= 5) sum = add<T>(sum, column<T>(a, b, c, d, 4 * lane));
    if (taps >= 6) sum = add<T>(sum, column<T>(a, b, c, d, 5 * lane));
    if (taps >= 7) sum = add<T>(sum, column<T>(a, b, c, d, 6 * lane));
    v128.store(dst, finish(sum, rounded));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}

@inline function checked(dst: usize, src: usize, span: u64, limit: u64): bool {
  const end = u64(src) + span;
  return end <= limit && (dst <= src || u64(dst) >= end);
}

export function blur4x4(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16>(dst, a, b, c, d, blocks, 4, true);
}

export function sumBytes4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u8>(dst, a, b, c, d, blocks, 5, false);
}

export function sumHalfwords4x7(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16>(dst, a, b, c, d, blocks, 7, false);
}

export function sumWords4x3(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u32>(dst, a, b, c, d, blocks, 3, false);
}
