// The header's post-decrement and both advancing pointers remain live.
// The static load offsets also affect which input spans can be grouped.
export function matched(a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0xfffffff8;
  while (n--) {
    result += u32(!v128.any_true(v128.xor(v128.load(a, 1), v128.load(b, 3))));
    a += 16;
    b += 16;
  }
  return result + u32(a) * 3 + u32(b) * 5 + (n << 24);
}

export function changed(a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0xfffffff8;
  while (n--) {
    result += u32(v128.any_true(v128.xor(v128.load(a, 1), v128.load(b, 3))));
    a += 16;
    b += 16;
  }
  return result + u32(a) * 3 + u32(b) * 5 + (n << 24);
}
