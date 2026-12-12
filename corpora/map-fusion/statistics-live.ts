export function dependentStatistics(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i32x4.add(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    sum = i32x4.add(sum, v128.load(dst + (usize(i) << 4)));
  }
  let flags = i32x4.splat(0);
  for (let i: u32 = 0; i < blocks; ++i) {
    flags = v128.or(flags, v128.xor(sum, v128.load(dst + (usize(i) << 4))));
  }
  return u32(i32x4.extract_lane(flags, 1));
}

export function trappingCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const signs = i8x16.bitmask(v128.load(dst + (usize(i) << 4)));
    hits += 64 / popcnt<u32>(signs);
  }
  return hits;
}

export function rawSignCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    hits += popcnt(i8x16.bitmask(v128.load(dst + (usize(i) << 4))));
  }
  return hits;
}

export function signedByteSum(dst: usize, a: usize, b: usize, blocks: u32): i32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0x7fffff00);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    const words = i32x4.extadd_pairwise_i16x8_s(i16x8.extadd_pairwise_i8x16_s(value));
    sum = i32x4.add(sum, words);
  }
  return i32x4.extract_lane(sum, 1) + 3 * i32x4.extract_lane(sum, 3);
}

export function unsignedByteSum(dst: usize, a: usize, b: usize, blocks: u32): i32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0x7fffff00);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
    sum = i32x4.add(sum, words);
  }
  return i32x4.extract_lane(sum, 1) + 3 * i32x4.extract_lane(sum, 3);
}

export function recursiveByteSum(dst: usize, a: usize, b: usize, blocks: u32): i32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = i32x4.splat(0x7fffff00);
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.and(sum, v128.load(dst + (usize(i) << 4)));
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(value));
    sum = i32x4.add(sum, words);
  }
  return i32x4.extract_lane(sum, 1);
}

export function signedByteMinimum(dst: usize, a: usize, b: usize, blocks: u32): i32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let low = i8x16.splat(97);
  for (let i: u32 = 0; i < blocks; ++i) {
    low = i8x16.min_s(low, v128.load(dst + (usize(i) << 4)));
  }
  return i8x16.extract_lane_s(low, 1) + 3 * i8x16.extract_lane_s(low, 3);
}
