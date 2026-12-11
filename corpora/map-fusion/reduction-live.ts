export function observeReduction(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  let last: usize = 7;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    last = usize(i) << 4;
    v128.store(dst + last, i32x4.add(v128.load(a + last), v128.load(b + last)));
  }
  let sum = i32x4.splat(0);
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    sum = i32x4.add(sum, v128.load(dst + (usize(j) << 4)));
  }
  return i * 5 + j * 3 + u32(last) * 7 + u32(i32x4.extract_lane(sum, 0));
}

export function preserveSeed(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(a + offset), v128.load(b + offset)));
  }
  let sum = v128.load(a);
  for (let j: u32 = 0; j < blocks; ++j) {
    sum = v128.or(sum, v128.load(dst + (usize(j) << 4)));
  }
  return u32(i32x4.extract_lane(sum, 0));
}
