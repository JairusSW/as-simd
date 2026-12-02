
@inline export function move<T>(dst: usize, src: usize): void {
  store<T>(dst, load<T>(src));
}
