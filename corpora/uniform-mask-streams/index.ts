// The mask is the second input and the alternate selection source is the
// third. The binary maps use the same signature for the corpus drivers.

export function bitmapIntersection(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}

export function bitmapUnion(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}

export function bitmapDifference(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}

export function selectBytes(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.bitselect(v128.load(a), v128.load(b), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
    b += 16;
  }
}

export function minBytes(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.min_u(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}

export function maxWords(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.max_u(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}

export function multiplyWords(dst: usize, a: usize, mask: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.mul(v128.load(a), v128.load(mask)));
    dst += 16;
    a += 16;
    mask += 16;
  }
}
