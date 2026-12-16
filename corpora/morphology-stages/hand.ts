// Factored stencil with one shared pivot per vector block.

export function openByte(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(src);
    const b = v128.load(src, 1);
    const c = v128.load(src, 2);
    const d = v128.load(src, 3);
    const e = v128.load(src, 4);
    const left = i8x16.min_u(c, i8x16.max_u(a, d));
    const right = i8x16.max_u(b, i8x16.min_u(d, e));
    v128.store(dst, i8x16.min_u(left, right));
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
    const left = i8x16.max_u(c, i8x16.min_u(a, d));
    const right = i8x16.min_u(b, i8x16.max_u(d, e));
    v128.store(dst, i8x16.max_u(left, right));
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
    const left = i16x8.min_s(c, i16x8.max_s(a, d));
    const right = i16x8.max_s(b, i16x8.min_s(d, e));
    v128.store(dst, i16x8.min_s(left, right));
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
    const left = i32x4.max_u(c, i32x4.min_u(a, d));
    const right = i32x4.min_u(b, i32x4.max_u(d, e));
    v128.store(dst, i32x4.max_u(left, right));
    dst += 16;
    src += 16;
  }
}
