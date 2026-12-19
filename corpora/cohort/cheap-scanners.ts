// Independent single-predicate byte counters for the x64 batching gate.
export function asciiBytes(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const bytes = v128.load(p);
    count += popcnt(i8x16.bitmask(i8x16.lt_u(bytes, i8x16.splat(-128))));
    p += 16;
  }
  return count;
}

export function highBytes(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const bytes = v128.load(p);
    count += popcnt(i8x16.bitmask(i8x16.ge_u(bytes, i8x16.splat(-128))));
    p += 16;
  }
  return count;
}

export function zeroBytes(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const bytes = v128.load(p);
    count += popcnt(i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(0))));
    p += 16;
  }
  return count;
}
