@inline function mark(address: usize, trace: usize, count: i32): usize {
  store<i32>(trace, load<i32>(trace) * 10 + count);
  return address;
}

export function dot(dst: usize, a: usize, b: usize, bias: usize, trace: usize): void {
  v128.store(dst, i32x4.relaxed_dot_i8x16_i7x16_add_s(
    v128.load(mark(a, trace, 1)),
    i8x16.min_u(v128.load(mark(b, trace, 2)), i8x16.splat(127)),
    v128.load(mark(bias, trace, 3)),
  ));
}

export function unbounded(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i16x8.relaxed_dot_i8x16_i7x16_s(v128.load(a), v128.load(b)));
}
