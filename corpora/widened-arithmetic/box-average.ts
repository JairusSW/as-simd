// One 2×2 box filter on two rows. The source rows include one extra sample.
@inline function widenedBytes(a: v128, b: v128, c: v128, d: v128): v128 {
  const lo = i16x8.add(
    i16x8.add(i16x8.extend_low_i8x16_u(a), i16x8.extend_low_i8x16_u(b)),
    i16x8.add(i16x8.extend_low_i8x16_u(c), i16x8.extend_low_i8x16_u(d)),
  );
  const hi = i16x8.add(
    i16x8.add(i16x8.extend_high_i8x16_u(a), i16x8.extend_high_i8x16_u(b)),
    i16x8.add(i16x8.extend_high_i8x16_u(c), i16x8.extend_high_i8x16_u(d)),
  );
  const bias = i16x8.splat(2);
  return i8x16.narrow_i16x8_u(i16x8.shr_u(i16x8.add(lo, bias), 2), i16x8.shr_u(i16x8.add(hi, bias), 2));
}

@inline function widenedHalfwords(a: v128, b: v128, c: v128, d: v128): v128 {
  const lo = i32x4.add(
    i32x4.add(i32x4.extend_low_i16x8_u(a), i32x4.extend_low_i16x8_u(b)),
    i32x4.add(i32x4.extend_low_i16x8_u(c), i32x4.extend_low_i16x8_u(d)),
  );
  const hi = i32x4.add(
    i32x4.add(i32x4.extend_high_i16x8_u(a), i32x4.extend_high_i16x8_u(b)),
    i32x4.add(i32x4.extend_high_i16x8_u(c), i32x4.extend_high_i16x8_u(d)),
  );
  const bias = i32x4.splat(2);
  return i16x8.narrow_i32x4_u(i32x4.shr_u(i32x4.add(lo, bias), 2), i32x4.shr_u(i32x4.add(hi, bias), 2));
}

@inline function rounded<T>(a: v128, b: v128, c: v128, d: v128): v128 {
  const x = v128.avgr<T>(a, b), y = v128.avgr<T>(c, d);
  // Each pair may already have rounded up by a half. If the outer
  // average also rounds up, subtract one when either pair rounded up.
  const innerOdd = v128.or(v128.xor(a, b), v128.xor(c, d));
  const correction = v128.and(v128.and(innerOdd, v128.xor(x, y)), v128.splat<T>(1));
  return v128.sub<T>(v128.avgr<T>(x, y), correction);
}

@inline function wordBox<T>(a: u64, b: u64, c: u64, d: u64): u64 {
  const width = sizeof<T>() * 8;
  const mask: u64 = width == 8 ? 0x00ff00ff00ff00ff : 0x0000ffff0000ffff;
  const bias: u64 = width == 8 ? 0x0002000200020002 : 0x0000000200000002;
  const even = (a & mask) + (b & mask) + (c & mask) + (d & mask) + bias;
  const odd = ((a >> width) & mask) + ((b >> width) & mask) +
    ((c >> width) & mask) + ((d >> width) & mask) + bias;
  return ((even >> 2) & mask) | ((odd << (width - 2)) & ~mask);
}

@inline function wordBoxVector<T>(dst: usize, a: usize, b: usize): void {
  const width = sizeof<T>();
  // Read all 16-byte windows before either store. The high-first store
  // leaves the full destination untouched if any byte would trap.
  const a0 = load<u64>(a), a1 = load<u64>(a, 8);
  const b0 = load<u64>(a + width), b1 = load<u64>(a + width, 8);
  const c0 = load<u64>(b), c1 = load<u64>(b, 8);
  const d0 = load<u64>(b + width), d1 = load<u64>(b + width, 8);
  store<u64>(dst, wordBox<T>(a1, b1, c1, d1), 8);
  store<u64>(dst, wordBox<T>(a0, b0, c0, d0));
}

@inline function vectorBox<T>(dst: usize, a: usize, b: usize): void {
  const x = v128.load(a), y = v128.load(a, sizeof<T>());
  const z = v128.load(b), w = v128.load(b, sizeof<T>());
  if (BOX_SCHEDULE != 0) {
    v128.store(dst, rounded<T>(x, y, z, w));
  } else if (sizeof<T>() == 1) {
    v128.store(dst, widenedBytes(x, y, z, w));
  } else {
    v128.store(dst, widenedHalfwords(x, y, z, w));
  }
}

@inline function box<T>(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (BOX_SCHEDULE == 3) {
    while (blocks >= 2) {
      vectorBox<T>(dst, a, b);
      wordBoxVector<T>(dst + 16, a + 16, b + 16);
      dst += 32; a += 32; b += 32;
      blocks -= 2;
    }
    if (blocks != 0) vectorBox<T>(dst, a, b);
    return;
  }
  while (blocks--) {
    if (BOX_SCHEDULE == 2) {
      wordBoxVector<T>(dst, a, b);
    } else {
      vectorBox<T>(dst, a, b);
    }
    dst += 16; a += 16; b += 16;
  }
}

export function boxBlur8(dst: usize, a: usize, b: usize, blocks: u32): void {
  box<u8>(dst, a, b, blocks);
}

export function boxBlur16(dst: usize, a: usize, b: usize, blocks: u32): void {
  box<u16>(dst, a, b, blocks);
}
