export function extractRed(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    const p0 = v128.and(v128.load(src), i32x4.splat(255));
    const p1 = v128.and(v128.load(src, 16), i32x4.splat(255));
    const p2 = v128.and(v128.load(src, 32), i32x4.splat(255));
    const p3 = v128.and(v128.load(src, 48), i32x4.splat(255));
    const lo = i16x8.narrow_i32x4_u(p0, p1);
    const hi = i16x8.narrow_i32x4_u(p2, p3);
    v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}

export function extractAlpha(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks >= 4) {
    const p0 = i32x4.shr_u(v128.load(src), 24);
    const p1 = i32x4.shr_u(v128.load(src, 16), 24);
    const p2 = i32x4.shr_u(v128.load(src, 32), 24);
    const p3 = i32x4.shr_u(v128.load(src, 48), 24);
    const lo = i16x8.narrow_i32x4_u(p0, p1);
    const hi = i16x8.narrow_i32x4_u(p2, p3);
    v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
    src += 64;
    dst += 16;
    blocks -= 4;
  }
}
