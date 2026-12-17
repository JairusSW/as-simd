@inline function add<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 1) return i8x16.add(a, b);
  if (sizeof<T>() == 2) return i16x8.add(a, b);
  return i32x4.add(a, b);
}

@inline function subtract<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 1) return i8x16.sub(a, b);
  if (sizeof<T>() == 2) return i16x8.sub(a, b);
  return i32x4.sub(a, b);
}

@inline function column<T>(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  return add<T>(add<T>(v128.load(a + offset), v128.load(b + offset)),
    add<T>(v128.load(c + offset), v128.load(d + offset)));
}

@inline function previous(bytes: usize, left: v128, right: v128): v128 {
  if (bytes == 1) return i8x16.shuffle(left, right, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30);
  if (bytes == 2) return i16x8.shuffle(left, right, 7, 8, 9, 10, 11, 12, 13, 14);
  if (bytes == 4) return i32x4.shuffle(left, right, 3, 4, 5, 6);
  return i64x2.shuffle(left, right, 1, 2);
}

@inline function last<T>(x: v128): v128 {
  if (sizeof<T>() == 1) return i8x16.splat(i8x16.extract_lane_s(x, 15));
  if (sizeof<T>() == 2) return i16x8.splat(i16x8.extract_lane_s(x, 7));
  return i32x4.splat(i32x4.extract_lane(x, 3));
}

@inline function prefix<T>(x: v128, carry: v128): v128 {
  const zero = i32x4.splat(0);
  const lane = sizeof<T>();
  x = add<T>(x, previous(lane, zero, x));
  x = add<T>(x, previous(lane * 2, zero, x));
  if (lane <= 2) x = add<T>(x, previous(lane * 4, zero, x));
  if (lane == 1) x = add<T>(x, previous(8, zero, x));
  return add<T>(x, carry);
}

@inline function checked(dst: usize, src: usize, footprint: u64, limit: u64): bool {
  const end = u64(src) + footprint;
  return end <= limit && (dst <= src || end <= u64(dst));
}

@inline function stream<T>(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32, taps: usize): void {
  const lane = sizeof<T>();
  const halo = (taps - 1) * lane;
  if (HAND && blocks > 4) {
    const span = u64(blocks) << 4;
    const footprint = span + u64(halo);
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && checked(dst, a, footprint, limit) &&
        checked(dst, b, footprint, limit) && checked(dst, c, footprint, limit) &&
        checked(dst, d, footprint, limit)) {
      let carry = i32x4.splat(0);
      let p0 = prefix<T>(column<T>(a, b, c, d, 0), carry);
      let p1 = prefix<T>(column<T>(a, b, c, d, 16), last<T>(p0));
      let p2 = i32x4.splat(0), p3 = p2, p4 = p2;
      if (halo > 16) p2 = prefix<T>(column<T>(a, b, c, d, 32), last<T>(p1));
      if (halo == 64) {
        p3 = prefix<T>(column<T>(a, b, c, d, 48), last<T>(p2));
        p4 = prefix<T>(column<T>(a, b, c, d, 64), last<T>(p3));
      }
      while (blocks > 5) {
        const end = halo == 16 ? p1 : halo == 24 ? i64x2.shuffle(p1, p2, 1, 2) : p4;
        v128.store(dst, subtract<T>(end, previous(lane, carry, p0)));
        carry = last<T>(p0);
        p0 = p1;
        if (halo == 16) p1 = prefix<T>(column<T>(a, b, c, d, 32), last<T>(p1));
        else {
          p1 = p2;
          if (halo == 24) p2 = prefix<T>(column<T>(a, b, c, d, 48), last<T>(p2));
          else {
            p2 = p3;
            p3 = p4;
            p4 = prefix<T>(column<T>(a, b, c, d, 80), last<T>(p4));
          }
        }
        dst += 16; a += 16; b += 16; c += 16; d += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    const lo = add<T>(add<T>(column<T>(a, b, c, d, 0), column<T>(a, b, c, d, lane)),
      add<T>(column<T>(a, b, c, d, 2 * lane), column<T>(a, b, c, d, 3 * lane)));
    const next = add<T>(add<T>(column<T>(a, b, c, d, 4 * lane), column<T>(a, b, c, d, 5 * lane)),
      add<T>(column<T>(a, b, c, d, 6 * lane), column<T>(a, b, c, d, 7 * lane)));
    const third = add<T>(add<T>(column<T>(a, b, c, d, 8 * lane), column<T>(a, b, c, d, 9 * lane)),
      add<T>(column<T>(a, b, c, d, 10 * lane), column<T>(a, b, c, d, 11 * lane)));
    let sum = add<T>(add<T>(lo, next), add<T>(third, column<T>(a, b, c, d, 12 * lane)));
    if (taps == 17) {
      const extra = add<T>(add<T>(column<T>(a, b, c, d, 13 * lane), column<T>(a, b, c, d, 14 * lane)),
        add<T>(column<T>(a, b, c, d, 15 * lane), column<T>(a, b, c, d, 16 * lane)));
      sum = add<T>(sum, extra);
    }
    v128.store(dst, sum);
    dst += 16; a += 16; b += 16; c += 16; d += 16;
  }
}

export function sumBytes4x17(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u8>(dst, a, b, c, d, blocks, 17);
}

export function sumHalfwords4x13(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16>(dst, a, b, c, d, blocks, 13);
}

export function sumWords4x17(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u32>(dst, a, b, c, d, blocks, 17);
}
