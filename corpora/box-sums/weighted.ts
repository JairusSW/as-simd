@inline function add<T>(a: v128, b: v128): v128 {
  return sizeof<T>() == 2 ? i16x8.add(a, b) : i32x4.add(a, b);
}

@inline function sub<T>(a: v128, b: v128): v128 {
  return sizeof<T>() == 2 ? i16x8.sub(a, b) : i32x4.sub(a, b);
}

@inline function column<T, Filter>(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  const p = v128.load(a + offset), q = v128.load(b + offset);
  const r = v128.load(c + offset), s = v128.load(d + offset);
  if (isBoolean<Filter>()) return i16x8.sub(i16x8.add(p, i16x8.shl(q, 1)), i16x8.add(i16x8.shl(r, 1), s));
  if (sizeof<T>() == 2) return i16x8.sub(i16x8.add(p, q), i16x8.add(r, s));
  return i32x4.sub(i32x4.add(i32x4.mul(p, i32x4.splat(3)), q), i32x4.shl(i32x4.add(r, s), 1));
}

@inline function shiftIn(bytes: usize, left: v128, right: v128): v128 {
  if (bytes == 2) return i16x8.shuffle(left, right, 7, 8, 9, 10, 11, 12, 13, 14);
  if (bytes == 4) return i32x4.shuffle(left, right, 3, 4, 5, 6);
  return i64x2.shuffle(left, right, 1, 2);
}

@inline function last<T>(x: v128): v128 {
  return sizeof<T>() == 2 ? i16x8.splat(i16x8.extract_lane_s(x, 7)) : i32x4.splat(i32x4.extract_lane(x, 3));
}

@inline function prefix<T>(x: v128, carry: v128): v128 {
  const zero = i32x4.splat(0);
  x = add<T>(x, shiftIn(sizeof<T>(), zero, x));
  x = add<T>(x, shiftIn(2 * sizeof<T>(), zero, x));
  if (sizeof<T>() == 2) x = add<T>(x, shiftIn(8, zero, x));
  return add<T>(x, carry);
}

@inline function stream<T, Filter>(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  const step = sizeof<T>();
  if (HAND && blocks >= 4) {
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && safe(dst, a, span, limit) && safe(dst, b, span, limit) &&
        safe(dst, c, span, limit) && safe(dst, d, span, limit)) {
      let carry = i32x4.splat(0);
      let lo = prefix<T>(column<T, Filter>(a, b, c, d, 0), carry);
      let hi = prefix<T>(column<T, Filter>(a, b, c, d, 16), last<T>(lo));
      while (blocks > 2) {
        v128.store(dst, sub<T>(hi, shiftIn(step, carry, lo)));
        carry = last<T>(lo);
        lo = hi;
        hi = prefix<T>(column<T, Filter>(a, b, c, d, 32), last<T>(hi));
        dst += 16; a += 16; b += 16; c += 16; d += 16;
        --blocks;
      }
    }
  }
  while (blocks--) {
    let sum = add<T>(
      add<T>(column<T, Filter>(a, b, c, d, 0), column<T, Filter>(a, b, c, d, step)),
      add<T>(column<T, Filter>(a, b, c, d, 2 * step), column<T, Filter>(a, b, c, d, 3 * step)));
    if (sizeof<T>() == 2) {
      sum = add<T>(sum, add<T>(
        add<T>(column<T, Filter>(a, b, c, d, 4 * step), column<T, Filter>(a, b, c, d, 5 * step)),
        add<T>(column<T, Filter>(a, b, c, d, 6 * step), column<T, Filter>(a, b, c, d, 7 * step))));
    }
    v128.store(dst, add<T>(sum, column<T, Filter>(a, b, c, d, 16)));
    dst += 16; a += 16; b += 16; c += 16; d += 16;
  }
}

@inline function safe(dst: usize, src: usize, span: u64, limit: u64): bool {
  const end = u64(src) + span + 16;
  return end <= limit && (dst <= src || end <= u64(dst));
}

export function edgeHalfwords4x9(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16, i32>(dst, a, b, c, d, blocks);
}

export function weightedEdgeHalfwords4x9(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u16, bool>(dst, a, b, c, d, blocks);
}

export function weightedEdgeWords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  stream<u32, i32>(dst, a, b, c, d, blocks);
}
