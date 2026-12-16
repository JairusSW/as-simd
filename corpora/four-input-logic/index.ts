export function priorityOverlay(dst: usize, first: usize, second: usize, third: usize, fourth: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second), c = v128.load(third), d = v128.load(fourth);
    const value = v128.or(v128.or(v128.andnot(v128.and(a, c), d), v128.and(b, d)),
      v128.and(v128.and(a, c), v128.and(b, d)));
    v128.store(dst, value);
    dst += 16;
    first += 16;
    second += 16;
    third += 16;
    fourth += 16;
  }
}

export function gatedDifference(dst: usize, first: usize, second: usize, third: usize, fourth: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second), c = v128.load(third), d = v128.load(fourth);
    const value = v128.or(
      v128.or(v128.and(v128.andnot(a, b), c), v128.and(v128.andnot(b, a), c)),
      v128.or(v128.and(v128.andnot(a, b), d), v128.and(v128.andnot(b, a), d)));
    v128.store(dst, value);
    dst += 16;
    first += 16;
    second += 16;
    third += 16;
    fourth += 16;
  }
}

export function blockedUnion(dst: usize, first: usize, second: usize, third: usize, fourth: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second), c = v128.load(third), d = v128.load(fourth);
    const value = v128.or(v128.or(v128.andnot(a, c), v128.andnot(a, d)),
      v128.or(v128.andnot(b, c), v128.andnot(b, d)));
    v128.store(dst, value);
    dst += 16;
    first += 16;
    second += 16;
    third += 16;
    fourth += 16;
  }
}
