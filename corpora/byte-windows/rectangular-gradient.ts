const PITCH: usize = 256;

@inline function extremum<T, High>(a: v128, b: v128): v128 {
  return isBoolean<High>() ? v128.max<T>(a, b) : v128.min<T>(a, b);
}

@inline function reduce3<T, High>(a: v128, b: v128, c: v128): v128 {
  return extremum<T, High>(extremum<T, High>(a, b), c);
}

@inline function reduce5<T, High>(a: v128, b: v128, c: v128, d: v128, e: v128): v128 {
  return HAND ? extremum<T, High>(reduce3<T, High>(a, b, c), extremum<T, High>(d, e))
    : reduce3<T, High>(reduce3<T, High>(a, b, c), d, e);
}

@inline function reduce7<T, High>(a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128): v128 {
  return HAND ? extremum<T, High>(extremum<T, High>(extremum<T, High>(a, b), extremum<T, High>(c, d)),
    reduce3<T, High>(e, f, g)) : reduce5<T, High>(reduce3<T, High>(a, b, c), d, e, f, g);
}

@inline function range5x5<T, Step>(a: usize, b: usize, c: usize, d: usize, e: usize): v128 {
  const a0 = v128.load(a), b0 = v128.load(b), c0 = v128.load(c), d0 = v128.load(d), e0 = v128.load(e);
  const a1 = v128.load(a, 1 * sizeof<Step>()), b1 = v128.load(b, 1 * sizeof<Step>()), c1 = v128.load(c, 1 * sizeof<Step>()), d1 = v128.load(d, 1 * sizeof<Step>()), e1 = v128.load(e, 1 * sizeof<Step>());
  const a2 = v128.load(a, 2 * sizeof<Step>()), b2 = v128.load(b, 2 * sizeof<Step>()), c2 = v128.load(c, 2 * sizeof<Step>()), d2 = v128.load(d, 2 * sizeof<Step>()), e2 = v128.load(e, 2 * sizeof<Step>());
  const a3 = v128.load(a, 3 * sizeof<Step>()), b3 = v128.load(b, 3 * sizeof<Step>()), c3 = v128.load(c, 3 * sizeof<Step>()), d3 = v128.load(d, 3 * sizeof<Step>()), e3 = v128.load(e, 3 * sizeof<Step>());
  const a4 = v128.load(a, 4 * sizeof<Step>()), b4 = v128.load(b, 4 * sizeof<Step>()), c4 = v128.load(c, 4 * sizeof<Step>()), d4 = v128.load(d, 4 * sizeof<Step>()), e4 = v128.load(e, 4 * sizeof<Step>());
  const high = reduce5<T, bool>(
    reduce5<T, bool>(a0, b0, c0, d0, e0),
    reduce5<T, bool>(a1, b1, c1, d1, e1),
    reduce5<T, bool>(a2, b2, c2, d2, e2),
    reduce5<T, bool>(a3, b3, c3, d3, e3),
    reduce5<T, bool>(a4, b4, c4, d4, e4));
  const low = reduce5<T, i32>(
    reduce5<T, i32>(a0, b0, c0, d0, e0),
    reduce5<T, i32>(a1, b1, c1, d1, e1),
    reduce5<T, i32>(a2, b2, c2, d2, e2),
    reduce5<T, i32>(a3, b3, c3, d3, e3),
    reduce5<T, i32>(a4, b4, c4, d4, e4));
  return v128.sub<T>(high, low);
}

@inline function range7x3<T, Step>(a: usize, b: usize, c: usize): v128 {
  const a0 = v128.load(a), b0 = v128.load(b), c0 = v128.load(c);
  const a1 = v128.load(a, 1 * sizeof<Step>()), b1 = v128.load(b, 1 * sizeof<Step>()), c1 = v128.load(c, 1 * sizeof<Step>());
  const a2 = v128.load(a, 2 * sizeof<Step>()), b2 = v128.load(b, 2 * sizeof<Step>()), c2 = v128.load(c, 2 * sizeof<Step>());
  const a3 = v128.load(a, 3 * sizeof<Step>()), b3 = v128.load(b, 3 * sizeof<Step>()), c3 = v128.load(c, 3 * sizeof<Step>());
  const a4 = v128.load(a, 4 * sizeof<Step>()), b4 = v128.load(b, 4 * sizeof<Step>()), c4 = v128.load(c, 4 * sizeof<Step>());
  const a5 = v128.load(a, 5 * sizeof<Step>()), b5 = v128.load(b, 5 * sizeof<Step>()), c5 = v128.load(c, 5 * sizeof<Step>());
  const a6 = v128.load(a, 6 * sizeof<Step>()), b6 = v128.load(b, 6 * sizeof<Step>()), c6 = v128.load(c, 6 * sizeof<Step>());
  const high = reduce7<T, bool>(
    reduce3<T, bool>(a0, b0, c0),
    reduce3<T, bool>(a1, b1, c1),
    reduce3<T, bool>(a2, b2, c2),
    reduce3<T, bool>(a3, b3, c3),
    reduce3<T, bool>(a4, b4, c4),
    reduce3<T, bool>(a5, b5, c5),
    reduce3<T, bool>(a6, b6, c6));
  const low = reduce7<T, i32>(
    reduce3<T, i32>(a0, b0, c0),
    reduce3<T, i32>(a1, b1, c1),
    reduce3<T, i32>(a2, b2, c2),
    reduce3<T, i32>(a3, b3, c3),
    reduce3<T, i32>(a4, b4, c4),
    reduce3<T, i32>(a5, b5, c5),
    reduce3<T, i32>(a6, b6, c6));
  return v128.sub<T>(high, low);
}

@inline function range5x3<T, Step>(a: usize, b: usize, c: usize): v128 {
  const a0 = v128.load(a), b0 = v128.load(b), c0 = v128.load(c);
  const a1 = v128.load(a, 1 * sizeof<Step>()), b1 = v128.load(b, 1 * sizeof<Step>()), c1 = v128.load(c, 1 * sizeof<Step>());
  const a2 = v128.load(a, 2 * sizeof<Step>()), b2 = v128.load(b, 2 * sizeof<Step>()), c2 = v128.load(c, 2 * sizeof<Step>());
  const a3 = v128.load(a, 3 * sizeof<Step>()), b3 = v128.load(b, 3 * sizeof<Step>()), c3 = v128.load(c, 3 * sizeof<Step>());
  const a4 = v128.load(a, 4 * sizeof<Step>()), b4 = v128.load(b, 4 * sizeof<Step>()), c4 = v128.load(c, 4 * sizeof<Step>());
  const high = reduce5<T, bool>(
    reduce3<T, bool>(a0, b0, c0),
    reduce3<T, bool>(a1, b1, c1),
    reduce3<T, bool>(a2, b2, c2),
    reduce3<T, bool>(a3, b3, c3),
    reduce3<T, bool>(a4, b4, c4));
  const low = reduce5<T, i32>(
    reduce3<T, i32>(a0, b0, c0),
    reduce3<T, i32>(a1, b1, c1),
    reduce3<T, i32>(a2, b2, c2),
    reduce3<T, i32>(a3, b3, c3),
    reduce3<T, i32>(a4, b4, c4));
  return v128.sub<T>(high, low);
}

export function gradientGray5x5(dst: usize, a: usize, blocks: u32): void {
  let b = a + 1 * PITCH;
  let c = a + 2 * PITCH;
  let d = a + 3 * PITCH;
  let e = a + 4 * PITCH;
  while (blocks--) {
    v128.store(dst, range5x5<u8, u8>(a, b, c, d, e));
    a += 16;
    b += 16;
    c += 16;
    d += 16;
    e += 16;
    dst += 16;
  }
}

export function gradientSigned7x3(dst: usize, a: usize, blocks: u32): void {
  let b = a + 1 * PITCH;
  let c = a + 2 * PITCH;
  while (blocks--) {
    v128.store(dst, range7x3<i16, u16>(a, b, c));
    a += 16;
    b += 16;
    c += 16;
    dst += 16;
  }
}

export function gradientDepth5x3(dst: usize, a: usize, blocks: u32): void {
  let b = a + 1 * PITCH;
  let c = a + 2 * PITCH;
  while (blocks--) {
    v128.store(dst, range5x3<u32, u32>(a, b, c));
    a += 16;
    b += 16;
    c += 16;
    dst += 16;
  }
}

export function gradientRGBA5x3(dst: usize, a: usize, blocks: u32): void {
  let b = a + 1 * PITCH;
  let c = a + 2 * PITCH;
  while (blocks--) {
    v128.store(dst, range5x3<u8, u32>(a, b, c));
    a += 16;
    b += 16;
    c += 16;
    dst += 16;
  }
}
