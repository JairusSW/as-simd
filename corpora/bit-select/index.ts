// Keep selected signal bits from the new sample and the rest from its history.
export function mergeBitPlanes(dst: usize, input: usize, history: usize, blocks: i32): void {
  const mask = i16x8.splat(0x5555);
  while (blocks-- > 0) {
    const a = v128.load(input), b = v128.load(history);
    const value = HAND ? v128.bitselect(a, b, mask)
      : v128.xor(b, v128.and(mask, v128.xor(a, b)));
    v128.store(dst, value);
    input += 16;
    history += 16;
    dst += 16;
  }
}

// Replace negative pixel differences with a value from the reference frame.
export function replaceNegative(dst: usize, input: usize, reference: usize, blocks: i32): void {
  while (blocks-- > 0) {
    const a = v128.load(input), b = v128.load(reference);
    const mask = i16x8.lt_s(a, i16x8.splat(0));
    const value = HAND ? v128.bitselect(b, a, mask)
      : v128.or(v128.and(b, mask), v128.andnot(a, mask));
    v128.store(dst, value);
    input += 16;
    reference += 16;
    dst += 16;
  }
}
