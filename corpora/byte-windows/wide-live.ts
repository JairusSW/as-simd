export function wideDepth(dst: usize, src: usize, count: u32): u32 {
  let secondary: usize = 23;
  while (count--) {
    v128.store(dst, i32x4.min_u(
      i32x4.min_u(
        i32x4.min_u(i32x4.min_u(v128.load(src), v128.load(src, 4)), i32x4.min_u(v128.load(src, 8), v128.load(src, 12))),
        i32x4.min_u(i32x4.min_u(v128.load(src, 16), v128.load(src, 20)), i32x4.min_u(v128.load(src, 24), v128.load(src, 28))),
      ),
      v128.load(src, 32),
    ));
    dst += 16;
    src += 16;
    secondary += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + <u32>secondary * 11 + count;
}
