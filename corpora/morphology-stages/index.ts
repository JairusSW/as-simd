export function openByte(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src);
    const b = v128.load(src, 1);
    const c = v128.load(src, 2);
    const d = v128.load(src, 3);
    const e = v128.load(src, 4);
    const first = i8x16.min_u(i8x16.min_u(a, b), c);
    const middle = i8x16.min_u(b, i8x16.min_u(d, c));
    const last = i8x16.min_u(i8x16.min_u(e, d), c);
    v128.store(dst, i8x16.max_u(first, i8x16.max_u(last, middle)));
    dst += 16;
    src += 16;
  }
}

export function closePixelChannel(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src);
    const b = v128.load(src, 4);
    const c = v128.load(src, 8);
    const d = v128.load(src, 12);
    const e = v128.load(src, 16);
    const first = i8x16.max_u(i8x16.max_u(a, b), c);
    const middle = i8x16.max_u(b, i8x16.max_u(d, c));
    const last = i8x16.max_u(i8x16.max_u(e, d), c);
    v128.store(dst, i8x16.min_u(first, i8x16.min_u(last, middle)));
    dst += 16;
    src += 16;
  }
}

export function openHeight(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src);
    const b = v128.load(src, 2);
    const c = v128.load(src, 4);
    const d = v128.load(src, 6);
    const e = v128.load(src, 8);
    const first = i16x8.min_s(i16x8.min_s(a, b), c);
    const middle = i16x8.min_s(b, i16x8.min_s(d, c));
    const last = i16x8.min_s(i16x8.min_s(e, d), c);
    v128.store(dst, i16x8.max_s(first, i16x8.max_s(last, middle)));
    dst += 16;
    src += 16;
  }
}

export function closeDepth(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src);
    const b = v128.load(src, 4);
    const c = v128.load(src, 8);
    const d = v128.load(src, 12);
    const e = v128.load(src, 16);
    const first = i32x4.max_u(i32x4.max_u(a, b), c);
    const middle = i32x4.max_u(b, i32x4.max_u(d, c));
    const last = i32x4.max_u(i32x4.max_u(e, d), c);
    v128.store(dst, i32x4.min_u(first, i32x4.min_u(last, middle)));
    dst += 16;
    src += 16;
  }
}
