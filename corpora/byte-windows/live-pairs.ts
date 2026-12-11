export function byte(dst: usize, src: usize, count: u32): u32 {
  let secondary: usize = 23;
  while (count--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
    secondary += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + <u32>secondary * 11 + count;
}

export function pcm(dst: usize, src: usize, count: u32): u32 {
  let secondary: usize = 23;
  while (count--) {
    v128.store(dst, i16x8.min_s(i16x8.min_s(v128.load(src), v128.load(src, 2)), v128.load(src, 4)));
    dst += 16;
    src += 16;
    secondary += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + <u32>secondary * 11 + count;
}

export function depth(dst: usize, src: usize, count: u32): u32 {
  let secondary: usize = 23;
  while (count--) {
    v128.store(dst, i32x4.max_u(i32x4.max_u(v128.load(src), v128.load(src, 4)), v128.load(src, 8)));
    dst += 16;
    src += 16;
    secondary += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + <u32>secondary * 11 + count;
}
