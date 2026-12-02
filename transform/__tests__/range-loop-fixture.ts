export function gain(dst: usize, src: usize, start: i32, end: i32): i32 {
  let i = start;
  for (; i < end; i += 16) {
    const offset = i & 255;
    v128.store(dst + offset, f32x4.mul(v128.load(src + offset), f32x4.splat(2)));
  }
  return i;
}

export function addInclusive(dst: usize, start: u32, end: u32): u32 {
  let i = start;
  for (; i <= end; i += 3) {
    const offset = i & 255;
    v128.store(dst + offset, i8x16.add(v128.load(dst + offset), i8x16.splat(1)));
  }
  return i;
}
