// Both the last vector and the three advanced cursors are live at exit.
export function live(dst: usize, a: usize, b: usize, n: u32): u32 {
  let count: u32 = 0xfffffff8;
  let last = i32x4.splat(0);
  while (n--) {
    last = v128.xor(v128.load(a, 1), v128.load(b, 2));
    v128.store(dst, last, 3);
    count += u32(v128.any_true(last));
    a += 16;
    b += 16;
    dst += 16;
  }
  return count + u32(i32x4.extract_lane(last, 0)) + u32(a + 3 * b + 5 * dst) + (n << 24);
}
