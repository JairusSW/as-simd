// Observe both counts, the last loaded vector and the final induction value.
export function partition(p: usize, start: i32, len: i32, out: usize): void {
  let pos = start, a = 0x7ffffff0, b = -31;
  let last = i8x16.splat(7);
  while (pos + 16 <= len) {
    last = v128.load(p + <usize>pos);
    a += popcnt(i8x16.bitmask(i8x16.lt_s(last, i8x16.splat(5))));
    b += popcnt(i8x16.bitmask(i8x16.eq(last, i8x16.splat(0))));
    pos += 16;
  }
  store<i32>(out, a);
  store<i32>(out, b, 4);
  store<i32>(out, pos, 8);
  v128.store(out + 12, last);
}

// The second predicate reads the newly updated first counter.
export function dependent(p: usize, len: i32): u32 {
  let pos = 0, a = 0, b = 0;
  while (pos + 16 <= len) {
    const x = v128.load(p + <usize>pos);
    a += popcnt(i8x16.bitmask(i8x16.eq(x, i8x16.splat(0))));
    b += popcnt(i8x16.bitmask(i8x16.eq(x, i8x16.splat(<i8>a))));
    pos += 16;
  }
  return <u32>b;
}
