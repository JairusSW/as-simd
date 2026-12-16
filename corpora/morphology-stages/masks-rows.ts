@inline function max3(a: usize, b: usize, c: usize, offset: usize): v128 {
  return i8x16.max_u(i8x16.max_u(v128.load(a + offset), v128.load(b + offset)), v128.load(c + offset));
}

@inline function min4(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  return i8x16.min_u(i8x16.min_u(v128.load(a + offset), v128.load(b + offset)),
    i8x16.min_u(v128.load(c + offset), v128.load(d + offset)));
}

@inline function depth4(a: usize, b: usize, c: usize, d: usize, offset: usize): v128 {
  return i16x8.max_s(i16x8.max_s(v128.load(a + offset), v128.load(b + offset)),
    i16x8.max_s(v128.load(c + offset), v128.load(d + offset)));
}

export function dilateMask3x3(dst: usize, a: usize, b: usize, c: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const peak = i8x16.max_u(max3(a, b, c, 0), i8x16.max_u(max3(a, b, c, 1), max3(a, b, c, 2)));
    store<u16>(dst, u16(i8x16.bitmask(i8x16.gt_u(peak, i8x16.splat(-25)))));
    dst += 2;
    a += 16;
    b += 16;
    c += 16;
  }
}

export function erodeMask4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const low = i8x16.min_u(i8x16.min_u(min4(a, b, c, d, 0), min4(a, b, c, d, 1)),
      i8x16.min_u(i8x16.min_u(min4(a, b, c, d, 2), min4(a, b, c, d, 3)), min4(a, b, c, d, 4)));
    store<u16>(dst, u16(i8x16.bitmask(i8x16.gt_u(low, i8x16.splat(13)))));
    dst += 2;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}

export function depthMask4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const peak = i16x8.max_s(i16x8.max_s(depth4(a, b, c, d, 0), depth4(a, b, c, d, 2)),
      i16x8.max_s(i16x8.max_s(depth4(a, b, c, d, 4), depth4(a, b, c, d, 6)), depth4(a, b, c, d, 8)));
    store<u16>(dst, u16(i16x8.bitmask(i16x8.le_s(peak, i16x8.splat(28000)))));
    dst += 2;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}

export function erodeMask4x9(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const lo = i8x16.min_u(i8x16.min_u(min4(a, b, c, d, 0), min4(a, b, c, d, 1)),
      i8x16.min_u(min4(a, b, c, d, 2), min4(a, b, c, d, 3)));
    const hi = i8x16.min_u(i8x16.min_u(min4(a, b, c, d, 4), min4(a, b, c, d, 5)),
      i8x16.min_u(i8x16.min_u(min4(a, b, c, d, 6), min4(a, b, c, d, 7)), min4(a, b, c, d, 8)));
    store<u16>(dst, u16(i8x16.bitmask(i8x16.le_u(i8x16.min_u(lo, hi), i8x16.splat(8)))));
    dst += 2;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}
