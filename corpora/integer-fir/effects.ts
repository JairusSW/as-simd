@external("env", "record") declare function record(tap: i32): void;

@inline function sample(ptr: usize, tap: i32): v128 {
  record(tap);
  return v128.load(ptr);
}

export function effectful(dst: usize, src: usize): void {
  const a = i32x4.mul(sample(src, 0), i32x4.splat(3));
  const b = i32x4.mul(sample(src + 16, 1), i32x4.splat(5));
  const c = i32x4.mul(sample(src + 32, 2), i32x4.splat(3));
  const d = i32x4.mul(sample(src + 48, 3), i32x4.splat(5));
  v128.store(dst, i32x4.add(i32x4.add(a, b), i32x4.add(c, d)));
}
