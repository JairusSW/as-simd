export function copyRange(dst: usize, src: usize, first: i32, end: i32): i32 {
  let i = first;
  for (; i < end; ++i)
    v128.store(dst + (usize(i) << 4), v128.load(src + (usize(i) << 4)));
  return i;
}

export function ramp(dst: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (i << 4), i8x16.splat(<u8>i));
}
