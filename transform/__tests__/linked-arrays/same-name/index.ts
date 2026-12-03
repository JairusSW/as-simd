export function read(buffer: StaticArray<v128>): i64 {
  return load<i64>(changetype<usize>(buffer), 8);
}
