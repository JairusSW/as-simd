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

export function copyRemaining(dst: usize, src: usize, i: u32, size: u32): u32 {
  while (size - i >= 16) {
    v128.store(dst + i, v128.load(src + i));
    i += 16;
  }
  return i;
}

export function blendRange(dst: usize, a: usize, b: usize, i: i32, end: i32): i32 {
  for (; i < end; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
  return i;
}

export function maskedRange(dst: usize, a: usize, b: usize, c: usize, i: i32, end: i32): i32 {
  for (; i < end; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.xor(v128.load(a + offset), v128.load(b + offset)), v128.load(c + offset)));
  }
  return i;
}
