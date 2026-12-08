export function observe(dst: usize, a: usize, b: usize, count: u32): u32 {
  while (count--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(dst)));
    dst += 16;
    a += 16;
    b += 16;
  }
  return <u32>dst * 59 + <u32>a * 23 + <u32>b * 11 + count;
}
