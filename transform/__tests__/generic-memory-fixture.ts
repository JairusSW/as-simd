// This module has no SIMD imports or vector type annotations.
export function move<T>(dst: usize, src: usize): usize {
  store<T>(dst, load<T>(src, 1), 2);
  return sizeof<T>() + alignof<T>();
}
