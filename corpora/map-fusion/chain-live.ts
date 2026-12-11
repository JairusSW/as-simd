export function observeChain(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  let first: usize = 7, second: usize = 11, third: usize = 13;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    first = usize(i) << 4;
    v128.store(dst + first, i8x16.add_sat_u(v128.load(a + first), i8x16.splat(24)));
  }
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    second = usize(j) << 4;
    v128.store(dst + second, v128.xor(v128.load(dst + second), v128.load(b + second)));
  }
  let k: u32 = 0;
  for (; k < blocks; ++k) {
    third = usize(k) << 4;
    v128.store(dst + third, i8x16.shr_u(v128.load(dst + third), 1));
  }
  return i * 17 + j * 5 + k * 3 + u32(first) * 13 + u32(second) * 7 + u32(third);
}
