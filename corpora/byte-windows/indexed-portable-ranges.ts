export function minimumFrom(dst: usize, src: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.min_u(i8x16.min_u(v128.load(src + offset),
      v128.load(src + offset, 1)), v128.load(src + offset, 2)));
  }
}

export function maximumBytes(dst: usize, src: usize, first: usize, end: usize): void {
  for (let i: usize = first; i < end; i += 16) {
    v128.store(dst + i, i8x16.max_u(i8x16.max_u(v128.load(src + i),
      v128.load(src + i, 1)), v128.load(src + i, 2)));
  }
}

export function minimumSignedBytes(dst: usize, src: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; i += 16) {
    const offset = usize(i);
    v128.store(dst + offset, i8x16.min_u(i8x16.min_u(v128.load(src + offset),
      v128.load(src + offset, 1)), v128.load(src + offset, 2)));
  }
}
