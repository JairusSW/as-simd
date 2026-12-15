// Partial masks and nonzero constant shuffle lanes exercise the composed map
// independently of the benchmark. All loop indices remain live.
export function observeChannelMap(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  let first: usize = 3, second: usize = 5, third: usize = 7;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    first = usize(i) << 4;
    v128.store(dst + first, v128.xor(v128.load(src + first), i8x16.splat(53)));
  }
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    second = usize(j) << 4;
    const value = i8x16.shuffle(v128.load(dst + second), i8x16.splat(64),
      3, 16, 0, 2, 7, 16, 4, 6, 11, 16, 8, 10, 15, 16, 12, 14);
    v128.store(dst + second, v128.andnot(value, i8x16.splat(16)));
  }
  let k: u32 = 0;
  for (; k < blocks; ++k) {
    third = usize(k) << 4;
    v128.store(dst + third, v128.or(i8x16.splat(4), v128.load(dst + third)));
  }
  return i * 11 + j * 7 + 3 * k + u32(first ^ (second << 4) ^ (third << 8));
}
