// Each loop uses ordinary AssemblyScript SIMD, including when the transform emits SWAR.

export function smoothHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const tap0 = i16x8.add(i16x8.add(v128.load(a, 0), v128.load(d, 0)),
      i16x8.mul(i16x8.add(v128.load(b, 0), v128.load(c, 0)), i16x8.splat(3)));
    const tap1 = i16x8.add(i16x8.add(v128.load(a, 2), v128.load(d, 2)),
      i16x8.mul(i16x8.add(v128.load(b, 2), v128.load(c, 2)), i16x8.splat(3)));
    const tap2 = i16x8.add(i16x8.add(v128.load(a, 4), v128.load(d, 4)),
      i16x8.mul(i16x8.add(v128.load(b, 4), v128.load(c, 4)), i16x8.splat(3)));
    const tap3 = i16x8.add(i16x8.add(v128.load(a, 6), v128.load(d, 6)),
      i16x8.mul(i16x8.add(v128.load(b, 6), v128.load(c, 6)), i16x8.splat(3)));
    const tap4 = i16x8.add(i16x8.add(v128.load(a, 8), v128.load(d, 8)),
      i16x8.mul(i16x8.add(v128.load(b, 8), v128.load(c, 8)), i16x8.splat(3)));
    const edges = i16x8.add(tap0, tap4);
    const inner = i16x8.shl(i16x8.add(tap1, tap3), 2);
    const center = i16x8.mul(tap2, i16x8.splat(6));
    const sum = i16x8.add(edges, i16x8.add(inner, center));
    v128.store(dst, i16x8.shr_u(i16x8.add(sum, i16x8.splat(64)), 7));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}

export function gradientHalfwords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const tap0 = i16x8.add(i16x8.add(v128.load(a, 0), v128.load(d, 0)),
      i16x8.shl(i16x8.add(v128.load(b, 0), v128.load(c, 0)), 1));
    const tap1 = i16x8.add(i16x8.add(v128.load(a, 2), v128.load(d, 2)),
      i16x8.shl(i16x8.add(v128.load(b, 2), v128.load(c, 2)), 1));
    const tap3 = i16x8.add(i16x8.add(v128.load(a, 6), v128.load(d, 6)),
      i16x8.shl(i16x8.add(v128.load(b, 6), v128.load(c, 6)), 1));
    const tap4 = i16x8.add(i16x8.add(v128.load(a, 8), v128.load(d, 8)),
      i16x8.shl(i16x8.add(v128.load(b, 8), v128.load(c, 8)), 1));
    v128.store(dst, i16x8.sub(i16x8.add(tap3, tap4), i16x8.add(tap0, tap1)));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}

export function tentWords4x5(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): void {
  while (blocks--) {
    const tap0 = i32x4.add(i32x4.add(v128.load(a, 0), v128.load(d, 0)),
      i32x4.mul(i32x4.add(v128.load(b, 0), v128.load(c, 0)), i32x4.splat(3)));
    const tap1 = i32x4.add(i32x4.add(v128.load(a, 4), v128.load(d, 4)),
      i32x4.mul(i32x4.add(v128.load(b, 4), v128.load(c, 4)), i32x4.splat(3)));
    const tap2 = i32x4.add(i32x4.add(v128.load(a, 8), v128.load(d, 8)),
      i32x4.mul(i32x4.add(v128.load(b, 8), v128.load(c, 8)), i32x4.splat(3)));
    const tap3 = i32x4.add(i32x4.add(v128.load(a, 12), v128.load(d, 12)),
      i32x4.mul(i32x4.add(v128.load(b, 12), v128.load(c, 12)), i32x4.splat(3)));
    const tap4 = i32x4.add(i32x4.add(v128.load(a, 16), v128.load(d, 16)),
      i32x4.mul(i32x4.add(v128.load(b, 16), v128.load(c, 16)), i32x4.splat(3)));
    const edges = i32x4.add(tap0, tap4);
    const inner = i32x4.shl(i32x4.add(tap1, tap3), 1);
    const center = i32x4.mul(tap2, i32x4.splat(3));
    v128.store(dst, i32x4.add(edges, i32x4.add(inner, center)));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
    d += 16;
  }
}
