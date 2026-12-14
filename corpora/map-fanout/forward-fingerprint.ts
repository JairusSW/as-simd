const FIRST: u64 = 0xff51afd7ed558ccd;
const SECOND: u64 = 0xc4ceb9fe1a85ec53;

@inline function signature(value: v128): v128 {
  const a = i64x2.mul(v128.xor(value, i64x2.shr_u(value, 33)), i64x2.splat(FIRST));
  const b = i64x2.mul(v128.xor(a, i64x2.shr_u(a, 33)), i64x2.splat(SECOND));
  return v128.xor(b, i64x2.shr_u(b, 33));
}

@inline function signatureWord(value: u64): u64 {
  const a = (value ^ (value >> 33)) * FIRST;
  const b = (a ^ (a >> 33)) * SECOND;
  return b ^ (b >> 33);
}

@inline function render(a: v128, b: v128, kind: i32): v128 {
  if (kind == 0) return i16x8.add_sat_s(a, b);
  if (kind == 1) return i8x16.min_u(i8x16.avgr_u(a, b), i8x16.splat(i8(235)));
  if (HAND) {
    const bias = i16x8.splat(-32768);
    const x = v128.xor(a, bias), y = v128.xor(b, bias);
    const even = i8x16.shuffle(x, y, 0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24, 25, 28, 29);
    const odd = i8x16.shuffle(x, y, 2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31);
    return v128.xor(i16x8.avgr_u(even, odd), bias);
  }
  const scale = i16x8.splat(16384), round = i32x4.splat(16384);
  const x = i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(a, scale), round), 15);
  const y = i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(b, scale), round), 15);
  return i16x8.narrow_i32x4_s(x, y);
}

@inline function disjoint(a: usize, b: usize, span: u64): bool {
  return u64(a) + span <= u64(b) || u64(b) + span <= u64(a);
}

@inline function publish(dst: usize, hashes: usize, a: usize, b: usize, offset: usize, kind: i32): void {
  const value = render(v128.load(a + offset), v128.load(b + offset), kind);
  v128.store(dst + offset, value);
  store<u64>(hashes + offset, signatureWord(u64(i64x2.extract_lane(value, 0))));
  store<u64>(hashes + offset, signatureWord(u64(i64x2.extract_lane(value, 1))), 8);
}

@inline function handwritten(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32, kind: i32): bool {
  if (HAND) {
    const span = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (u64(dst) + span <= limit && u64(hashes) + span <= limit &&
        u64(a) + span <= limit && u64(b) + span <= limit &&
        disjoint(dst, hashes, span) && disjoint(dst, a, span) && disjoint(dst, b, span) &&
        disjoint(hashes, a, span) && disjoint(hashes, b, span)) {
      let i: u32 = 0;
      for (; blocks - i >= 4; i += 4) {
        const offset = usize(i) << 4;
        publish(dst, hashes, a, b, offset, kind);
        publish(dst, hashes, a, b, offset + 16, kind);
        publish(dst, hashes, a, b, offset + 32, kind);
        publish(dst, hashes, a, b, offset + 48, kind);
      }
      for (; i < blocks; ++i) publish(dst, hashes, a, b, usize(i) << 4, kind);
      return true;
    }
  }
  return false;
}

export function mixOutputFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && handwritten(dst, hashes, a, b, blocks, 0)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, signature(v128.load(dst + offset)));
  }
}
export function lumaOutputFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && handwritten(dst, hashes, a, b, blocks, 1)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const mean = i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset));
    v128.store(dst + offset, i8x16.min_u(mean, i8x16.splat(i8(235))));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, signature(v128.load(dst + offset)));
  }
}
export function stereoOutputFingerprint(dst: usize, hashes: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND && handwritten(dst, hashes, a, b, blocks, 2)) return;
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.narrow_i32x4_s(
      i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(v128.load(a + offset), i16x8.splat(16384)), i32x4.splat(16384)), 15),
      i32x4.shr_s(i32x4.add(i32x4.dot_i16x8_s(v128.load(b + offset), i16x8.splat(16384)), i32x4.splat(16384)), 15),
    ));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(hashes + offset, signature(v128.load(dst + offset)));
  }
}
