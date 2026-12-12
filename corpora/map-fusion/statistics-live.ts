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
