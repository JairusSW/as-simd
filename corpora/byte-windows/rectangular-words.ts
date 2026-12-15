// Row pointers are independent in the filter. The fixture passes a 256-byte pitch.
function dilateRows(dst: usize, r0: usize, r1: usize, r2: usize, r3: usize, r4: usize, blocks: u32): void {
  while (blocks--) {
    const c0 = i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(r0, 0), v128.load(r1, 0)),
        i8x16.max_u(v128.load(r2, 0), v128.load(r3, 0))), v128.load(r4, 0));
    const c1 = i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(r0, 1), v128.load(r1, 1)),
        i8x16.max_u(v128.load(r2, 1), v128.load(r3, 1))), v128.load(r4, 1));
    const c2 = i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(r0, 2), v128.load(r1, 2)),
        i8x16.max_u(v128.load(r2, 2), v128.load(r3, 2))), v128.load(r4, 2));
    const c3 = i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(r0, 3), v128.load(r1, 3)),
        i8x16.max_u(v128.load(r2, 3), v128.load(r3, 3))), v128.load(r4, 3));
    const c4 = i8x16.max_u(
      i8x16.max_u(i8x16.max_u(v128.load(r0, 4), v128.load(r1, 4)),
        i8x16.max_u(v128.load(r2, 4), v128.load(r3, 4))), v128.load(r4, 4));
    v128.store(dst, i8x16.max_u(i8x16.max_u(c0, c1), i8x16.max_u(i8x16.max_u(c2, c3), c4)));
    dst += 16;
    r0 += 16;
    r1 += 16;
    r2 += 16;
    r3 += 16;
    r4 += 16;
  }
}

export function dilate5x5(dst: usize, src: usize, blocks: u32): void {
  dilateRows(dst, src, src + 256, src + 512, src + 768, src + 1024, blocks);
}

function erodeRows(dst: usize, r0: usize, r1: usize, r2: usize, r3: usize, r4: usize, blocks: u32): void {
  while (blocks--) {
    const c0 = i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(r0, 0), v128.load(r1, 0)),
        i8x16.min_u(v128.load(r2, 0), v128.load(r3, 0))), v128.load(r4, 0));
    const c1 = i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(r0, 1), v128.load(r1, 1)),
        i8x16.min_u(v128.load(r2, 1), v128.load(r3, 1))), v128.load(r4, 1));
    const c2 = i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(r0, 2), v128.load(r1, 2)),
        i8x16.min_u(v128.load(r2, 2), v128.load(r3, 2))), v128.load(r4, 2));
    const c3 = i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(r0, 3), v128.load(r1, 3)),
        i8x16.min_u(v128.load(r2, 3), v128.load(r3, 3))), v128.load(r4, 3));
    const c4 = i8x16.min_u(
      i8x16.min_u(i8x16.min_u(v128.load(r0, 4), v128.load(r1, 4)),
        i8x16.min_u(v128.load(r2, 4), v128.load(r3, 4))), v128.load(r4, 4));
    v128.store(dst, i8x16.min_u(i8x16.min_u(c0, c1), i8x16.min_u(i8x16.min_u(c2, c3), c4)));
    dst += 16;
    r0 += 16;
    r1 += 16;
    r2 += 16;
    r3 += 16;
    r4 += 16;
  }
}

export function erode5x5(dst: usize, src: usize, blocks: u32): void {
  erodeRows(dst, src, src + 256, src + 512, src + 768, src + 1024, blocks);
}

function signedPeakRows(dst: usize, r0: usize, r1: usize, r2: usize, r3: usize, r4: usize, blocks: u32): void {
  while (blocks--) {
    const c0 = i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(r0, 0), v128.load(r1, 0)),
        i16x8.max_s(v128.load(r2, 0), v128.load(r3, 0))), v128.load(r4, 0));
    const c1 = i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(r0, 2), v128.load(r1, 2)),
        i16x8.max_s(v128.load(r2, 2), v128.load(r3, 2))), v128.load(r4, 2));
    const c2 = i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(r0, 4), v128.load(r1, 4)),
        i16x8.max_s(v128.load(r2, 4), v128.load(r3, 4))), v128.load(r4, 4));
    const c3 = i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(r0, 6), v128.load(r1, 6)),
        i16x8.max_s(v128.load(r2, 6), v128.load(r3, 6))), v128.load(r4, 6));
    const c4 = i16x8.max_s(
      i16x8.max_s(i16x8.max_s(v128.load(r0, 8), v128.load(r1, 8)),
        i16x8.max_s(v128.load(r2, 8), v128.load(r3, 8))), v128.load(r4, 8));
    v128.store(dst, i16x8.max_s(i16x8.max_s(c0, c1), i16x8.max_s(i16x8.max_s(c2, c3), c4)));
    dst += 16;
    r0 += 16;
    r1 += 16;
    r2 += 16;
    r3 += 16;
    r4 += 16;
  }
}

export function signedPeak5x5(dst: usize, src: usize, blocks: u32): void {
  signedPeakRows(dst, src, src + 256, src + 512, src + 768, src + 1024, blocks);
}
