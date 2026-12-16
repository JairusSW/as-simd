export function consensusMask(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const value = v128.or(v128.and(a, b), v128.or(v128.and(a, old), v128.and(b, old)));
    v128.store(dst, value);
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function disagreementMask(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const value = v128.or(v128.andnot(a, b), v128.or(v128.andnot(b, old), v128.andnot(old, a)));
    v128.store(dst, value);
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function unanimousMask(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const value = v128.or(v128.and(a, v128.and(b, old)), v128.not(v128.or(a, v128.or(b, old))));
    v128.store(dst, value);
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function maskedAgreement(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const value = v128.xor(v128.or(a, b), v128.or(a, old));
    v128.store(dst, value);
    dst += 16;
    left += 16;
    right += 16;
  }
}
