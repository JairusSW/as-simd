export function laplacianHalfwords3x3(dst: usize, a: usize, b: usize, c: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const outside = i16x8.add(v128.load(a, 2), v128.load(c, 2));
    const sides = i16x8.add(v128.load(b), v128.load(b, 4));
    const center = i16x8.shl(v128.load(b, 2), 2);
    v128.store(dst, i16x8.sub(i16x8.add(outside, sides), center));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
}

export function ridgeHalfwords3x5(dst: usize, a: usize, b: usize, c: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const outer0 = i16x8.add(v128.load(a, 2), v128.load(c, 2));
    const outer1 = i16x8.add(v128.load(a, 4), v128.load(c, 4));
    const outer2 = i16x8.add(v128.load(a, 6), v128.load(c, 6));
    const outside = i16x8.add(i16x8.add(outer0, outer2), i16x8.shl(outer1, 1));
    const far = i16x8.add(v128.load(b), v128.load(b, 8));
    const near = i16x8.shl(i16x8.add(v128.load(b, 2), v128.load(b, 6)), 1);
    const center = i16x8.mul(v128.load(b, 4), i16x8.splat(14));
    v128.store(dst, i16x8.sub(center, i16x8.add(outside, i16x8.add(far, near))));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
}

export function embossHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const outer0 = i16x8.add(v128.load(a), v128.load(d));
    const outer2 = i16x8.add(v128.load(a, 4), v128.load(d, 4));
    const outer4 = i16x8.add(v128.load(a, 8), v128.load(d, 8));
    const inner0 = i16x8.add(v128.load(b), v128.load(c));
    const inner1 = i16x8.add(v128.load(b, 2), v128.load(c, 2));
    const inner2 = i16x8.add(v128.load(b, 4), v128.load(c, 4));
    const inner3 = i16x8.add(v128.load(b, 6), v128.load(c, 6));
    const inner4 = i16x8.add(v128.load(b, 8), v128.load(c, 8));
    const positive = i16x8.add(i16x8.add(inner1, inner3), i16x8.mul(inner2, i16x8.splat(3)));
    const negative = i16x8.add(i16x8.add(outer0, outer2), i16x8.add(outer4, i16x8.add(inner0, inner4)));
    v128.store(dst, i16x8.sub(positive, negative));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}
