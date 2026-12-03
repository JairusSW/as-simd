// A nonzero seed and nonconsecutive lane order occur in rolling counters.
@inline
function accumulate(sum: i32, value: v128): i32 {
  const a = i32x4.extract_lane(value, 2), b = i32x4.extract_lane(value, 0);
  const c = i32x4.extract_lane(value, 3), d = i32x4.extract_lane(value, 1);
  if (GROUPED) return sum + (a + b + c + d);
  return a + sum + b + c + d;
}

export function counters(p: usize, n: u32): i32 {
  let sum = i32(0x7fffffff);
  while (n--) {
    sum = accumulate(sum, v128.load(p));
    p += 16;
  }
  return sum;
}

export function correlation(_: usize, p: usize, q: usize, n: u32): i32 {
  let sum = i32(0x7fffffff);
  while (n--) {
    sum = accumulate(sum, i32x4.dot_i16x8_s(v128.load(p), v128.load(q)));
    p += 16;
    q += 16;
  }
  return sum;
}
