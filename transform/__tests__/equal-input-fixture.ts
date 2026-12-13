export function liveCursors(dst: usize, left: usize, right: usize, count: u32): u32 {
  while (count--) {
    v128.store(dst, i16x8.eq(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
  return <u32>dst * 59 + <u32>left * 23 + <u32>right * 11 + count;
}
