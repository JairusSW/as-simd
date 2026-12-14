// Report both cursor addresses on early return and after the loop. The
// caller can use them for the unchanged prefix and subsequent patching.
export function resume(a: usize, b: usize, end: usize): u64 {
  while (a < end) {
    if (v128.any_true(v128.xor(v128.load(a), v128.load(b)))) return u64(a) << 32 | b;
    a += 16;
    b += 16;
  }
  return u64(a) << 32 | b;
}
