export function lumaLocal(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    const primary = v128.load(first);
    const selected = blocks & 1 ? primary : v128.load(second);
    v128.store(dst, i8x16.add_sat_u(selected, i8x16.splat(24)));
    dst += 16;
    first += 16;
    second += 16;
  }
}

export function pcmLocal(dst: usize, first: usize, second: usize, blocks: u32): void {
  while (blocks--) {
    let selected: v128 = blocks & 1 ? v128.load(first) : v128.load(second);
    selected = blocks & 2 ? i16x8.max_s(selected, i16x8.splat(-12000))
      : i16x8.min_s(selected, i16x8.splat(12000));
    v128.store(dst, selected);
    dst += 16;
    first += 16;
    second += 16;
  }
}
