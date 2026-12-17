export function cursorState(src: usize, blocks: u32): u64 {
  const start = src;
  let hits: u32 = 0;
  while (blocks--) {
    const bytes = v128.load(src);
    hits += popcnt(i8x16.bitmask(i8x16.ge_u(bytes, i8x16.splat(48))) &
      i8x16.bitmask(i8x16.le_u(bytes, i8x16.splat(57))));
    src += 16;
  }
  return (<u64>(src - start) << 32) | <u64>(hits - blocks);
}

export function gatedCursorState(src: usize, blocks: u32): u64 {
  const start = src;
  let hits: u32 = 7;
  while (blocks--) {
    const bytes = v128.load(src);
    hits += popcnt(i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(65))) |
      i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(67))) |
      i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(71))) |
      i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(84))));
    src += 16;
  }
  return (<u64>(src - start) << 32) | <u64>(hits - blocks);
}
