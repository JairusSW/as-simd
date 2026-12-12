@inline function bits(value: v128): u32 {
  return u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
}

export function intersectionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    sum += bits(v128.load(dst + (usize(i) << 4)));
  }
  return sum;
}

export function unionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.or(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    sum += bits(v128.load(dst + (usize(i) << 4)));
  }
  return sum;
}

export function xorCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    sum += bits(v128.load(dst + (usize(i) << 4)));
  }
  return sum;
}
