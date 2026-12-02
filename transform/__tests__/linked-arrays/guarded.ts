export function guardedRead(data: StaticArray<v128>): i32 {
  return i8x16.bitmask(data[0]);
}
