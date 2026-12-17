// A shifted three-lane window with live cursors and the postdecrement count.
export function liveByteMaximum(dst: usize, src: usize, count: u32, auxiliary: usize): u32 {
  while (count--) {
    v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    src += 16;
    dst += 16;
    auxiliary += 16;
  }
  return u32(dst) * 59 + u32(src) * 23 + count + u32(auxiliary);
}

export function liveMinimum(dst: usize, src: usize, count: u32): u32 {
  while (count--) {
    v128.store(dst, i32x4.min_u(
      v128.load(src, 12),
      i32x4.min_u(v128.load(src, 4), v128.load(src, 8)),
    ));
    src += 16;
    dst += 16;
  }
  return u32(dst) * 59 + u32(src) * 23 + count;
}

export function signedByteMaximum(dst: usize, src: usize, count: u32): void {
  while (count--) {
    v128.store(dst, i8x16.max_s(i8x16.max_s(v128.load(src), v128.load(src, 1)), v128.load(src, 2)));
    src += 16;
    dst += 16;
  }
}

export function signedHalfwordMinimum(dst: usize, src: usize, count: u32): void {
  while (count--) {
    v128.store(dst, i16x8.min_s(i16x8.min_s(v128.load(src), v128.load(src, 2)), v128.load(src, 4)));
    src += 16;
    dst += 16;
  }
}

// Four levels use the full read-ahead budget, including at the memory end.
export function nineTapMaximum(dst: usize, src: usize, count: u32): void {
  while (count--) {
    v128.store(dst, i8x16.max_s(
      i8x16.max_s(
        i8x16.max_s(i8x16.max_s(v128.load(src), v128.load(src, 1)),
          i8x16.max_s(v128.load(src, 2), v128.load(src, 3))),
        i8x16.max_s(i8x16.max_s(v128.load(src, 4), v128.load(src, 5)),
          i8x16.max_s(v128.load(src, 6), v128.load(src, 7))),
      ),
      v128.load(src, 8),
    ));
    dst += 16;
    src += 16;
  }
}
