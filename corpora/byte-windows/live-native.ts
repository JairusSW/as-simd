export function observe(dst: usize, src: usize, count: u32): u32 {
  let secondary: usize = 23;
  while (count--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    dst += 16;
    src += 16;
    secondary += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + <u32>secondary * 11 + count;
}

// A cropped row keeps the original stride and adds the crop to each load.
export function observeCrop(dst: usize, src: usize, count: u32): u32 {
  while (count--) {
    v128.store(dst, i8x16.min_u(i8x16.min_u(v128.load(src, 4), v128.load(src, 5)), v128.load(src, 6)));
    dst += 16;
    src += 16;
  }
  return <u32>dst * 59 + <u32>src * 23 + count;
}
