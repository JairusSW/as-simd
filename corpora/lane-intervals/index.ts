// Each channel has a separate signed acceptance window.
export function channelWindow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const low = i32x4(-3, -100, 12, -5);
  const high = i32x4(8, 80, 18, -1);
  const width = i32x4(12, 181, 7, 5);
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ? i32x4.lt_u(i32x4.sub(sample, low), width) :
      v128.and(i32x4.ge_s(sample, low), i32x4.le_s(sample, high));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Packet sequence counters wrap through zero on their way into the receive window.
export function wrappedSequence(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const low = i32x4(0, 16, 1024, 0x7fffffff);
  const high = i32x4(0xfffffff0, 0xffffff00, 0xffff0000, 0x90000000);
  const width = i32x4(0x11, 0x111, 0x10401, 0xf0000000);
  while (blocks--) {
    const sample = v128.load(src);
    const mask = HAND ? i32x4.lt_u(i32x4.sub(sample, high), width) :
      v128.or(i32x4.le_u(sample, low), i32x4.ge_u(sample, high));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Keep a pair of coordinate bins in separate fractional windows.
export function positionBand(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const low = f64x2(0.5, 9000.0);
  const end = f64x2(12.5, 9006.0);
  while (blocks--) {
    const packed = v128.load(src);
    const value = f64x2.convert_low_i32x4_u(packed);
    const mask = HAND ? i64x2.extend_low_i32x4_s(
      i32x4.le_u(i32x4.sub(packed, i32x4(1, 9000, 0, 0)), i32x4(11, 5, 0, 0))) :
      v128.and(f64x2.ge(value, low), f64x2.lt(value, end));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Screen two signed 64-bit event streams against independent time windows.
export function signedTimeWindow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const low = i64x2(-100, 9007199254740990);
  const high = i64x2(20, 9007199254741234);
  while (blocks--) {
    const stamp = v128.load(src);
    const mask = HAND ? i64x2.lt_s(i64x2.add(stamp, i64x2(-9223372036854775708, 9214364837600034818)),
      i64x2(-9223372036854775687, -9223372036854775563)) :
      v128.and(i64x2.ge_s(stamp, low), i64x2.le_s(stamp, high));
    v128.store(dst, mask);
    dst += 16;
    src += 16;
  }
}

// Apply a vector gain only when the block's timestamp is inside the current window.
export function timestampWindow(dst: usize, src: usize, timestamps: usize, blocks: u32): void {
  const begin: u64 = 9007199254740993;
  const end: u64 = 9007199254741248;
  while (blocks--) {
    const stamp = load<u64>(timestamps);
    const inside = HAND ? stamp - begin <= end - begin : (i32(stamp >= begin) & i32(stamp <= end)) != 0;
    const sample = v128.load(src);
    const adjusted = f32x4.mul(sample, f32x4.splat(1.25));
    v128.store(dst, v128.bitselect(adjusted, sample, i32x4.splat(-i32(inside))));
    dst += 16;
    src += 16;
    timestamps += 16;
  }
}
