// Compute the five integer moments needed for normalized image correlation.
// A tile contains at most 65,536 pixels so every sum fits in u32.
@inline function total(value: v128): u32 {
  return u32(i32x4.extract_lane(value, 0)) + u32(i32x4.extract_lane(value, 1)) +
    u32(i32x4.extract_lane(value, 2)) + u32(i32x4.extract_lane(value, 3));
}

@inline function bytePairs(value: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
}

export function imageMoments(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks) {
    const tile = min<u32>(blocks, 4096);
    let sumX: u32 = 0, sumY: u32 = 0, squareX: u32 = 0, squareY: u32 = 0, cross: u32 = 0;
    for (let i: u32 = 0; i < tile; ++i) {
      const x = v128.load(a), y = v128.load(b);
      const lowX = i16x8.extend_low_i8x16_u(x), highX = i16x8.extend_high_i8x16_u(x);
      const lowY = i16x8.extend_low_i8x16_u(y), highY = i16x8.extend_high_i8x16_u(y);
      const xx = i32x4.add(i32x4.dot_i16x8_s(lowX, lowX), i32x4.dot_i16x8_s(highX, highX));
      const yy = i32x4.add(i32x4.dot_i16x8_s(lowY, lowY), i32x4.dot_i16x8_s(highY, highY));
      const xy = i32x4.add(i32x4.dot_i16x8_s(lowX, lowY), i32x4.dot_i16x8_s(highX, highY));
      sumX += total(bytePairs(x));
      sumY += total(bytePairs(y));
      squareX += total(xx);
      squareY += total(yy);
      cross += total(xy);
      a += 16;
      b += 16;
    }
    store<u32>(dst, sumX);
    store<u32>(dst, sumY, 4);
    store<u32>(dst, squareX, 8);
    store<u32>(dst, squareY, 12);
    store<u32>(dst, cross, 16);
    dst += 20;
    blocks -= tile;
  }
}
